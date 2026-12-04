/**
 * occupancy-hold — a subject that was in a zone stays COUNTED until a
 * confirmed absence (planning#923).
 *
 * ## The gap it closes
 *
 * A live track that is still when its detection session closes ends with the
 * session, and the parked-object registry only learns of it later, from
 * repeated evidence (minutes). Between the two, the zone count depended on one
 * fresh session reading the spot — on cam 617 a weaker model on another node
 * read nothing, the zone fell to 0 and a FALSE "free" edge fired; the entry
 * born 11 minutes later fired a second "occupied". A "free" edge is a
 * destructive decision taken on one fallible read (D49).
 *
 * ## The rule
 *
 * A track that ends still, inside a zone, becomes a HELD candidate that counts
 * next to the registry's entries. It is released only by
 *  - `entry-handoff`: a registry entry of its class was born over it (silent:
 *    the entry counts instead, so the total does not move);
 *  - `track-resumed`: a live track of its class associates with it (the track
 *    counts itself);
 *  - `confirmed-absence`: {@link ABSENCE_READS_REQUIRED} reads of the spot that
 *    saw nothing there, at least {@link ABSENCE_MIN_GAP_MS} apart, none of them
 *    BLIND (`blindReadReason`);
 *  - `ttl`: the registry's own watched-time TTL, so a hold is never forever.
 */
import type { IScopedLogger } from '@dominevo/types'
import { iou, normaliseStationaryClass } from './stationary-match.js'
import { blindReadReason, type StationaryFrameRead } from './stationary-frame-read.js'
import {
  DEPARTURE_CONFIRM_MIN_GAP_MS,
  ENTRY_TTL_MS,
  WATCHED_GAP_CAP_MS,
  type StationaryBbox,
} from './stationary-types.js'
import { computeStationaryEntryZones } from './stationary-zones.js'
import type { Zone } from '@dominevo/types'

/** Absence reads needed before a hold lets go (D49: one read never destroys). */
export const ABSENCE_READS_REQUIRED = 2

/**
 * The least time between the two absence reads. Reuses the registry's own
 * departure-confirmation gap: at the 6-8 fps this pipeline runs, 3 s is 18-24
 * frames, so the two reads cannot be neighbouring frames of one optical event
 * (the failure D279 measured), and an occluder crossing the spot has left it.
 */
export const ABSENCE_MIN_GAP_MS = DEPARTURE_CONFIRM_MIN_GAP_MS

/** Per-device cap, so a noisy camera cannot grow the map without bound. */
const MAX_HELD_PER_DEVICE = 16
/** A sighting nobody closed within this long is forgotten. */
const SIGHTING_MAX_AGE_MS = 60 * 60_000
/** A blind-read line per hold at most this often (observed time). */
const BLIND_LOG_EVERY_MS = 30_000

export type HoldReleaseReason = 'entry-handoff' | 'track-resumed' | 'confirmed-absence' | 'ttl'

/** The last frame a live track was seen on. */
export interface TrackSighting {
  readonly trackId: string
  readonly className: string
  readonly bbox: StationaryBbox
  readonly frameWidth: number
  readonly frameHeight: number
  /** The tracker's own stillness verdict (`idle`) on that frame. */
  readonly still: boolean
  readonly at: number
}

export interface HeldCandidate {
  readonly id: string
  readonly trackId: string
  readonly className: string
  readonly bbox: StationaryBbox
  readonly frameWidth: number
  readonly frameHeight: number
}

interface HoldState extends HeldCandidate {
  watchedMs: number
  absentReads: number
  firstAbsentAt: number
  lastBlindLogAt: number
}

export interface HoldStepInput {
  readonly deviceId: number
  readonly timestamp: number
  /** The registry's entries now, same-class matching by `className`. */
  readonly entries: readonly { readonly className: string; readonly bbox: StationaryBbox }[]
  /** This frame's live tracks. */
  readonly tracked: readonly { readonly className: string; readonly bbox: StationaryBbox }[]
  /** The detector read of this frame, when the gate produced one for it. */
  readonly read: StationaryFrameRead | undefined
  /** The IoU at which a box is "the same subject" (the registry's wake bar). */
  readonly associationIou: number
  /** Watched-time TTL for this camera; the registry's when absent. */
  readonly ttlMs?: number
}

export interface HoldOpenInput {
  readonly deviceId: number
  readonly trackId: string
  /** The zones the sighting's box lies in; an empty list opens nothing. */
  readonly zones: readonly string[]
  readonly entries: readonly { readonly className: string; readonly bbox: StationaryBbox }[]
  readonly associationIou: number
  /** Classes the dedicated package path owns, never held here. */
  readonly excludedClasses: ReadonlySet<string>
}

export class OccupancyHolds {
  private readonly sightings = new Map<number, Map<string, TrackSighting>>()
  private readonly holds = new Map<number, Map<string, HoldState>>()
  private readonly lastFrameAt = new Map<number, number>()

  constructor(private readonly logger: IScopedLogger) {}

  /** Remember where each live track was last seen, and whether it was still. */
  noteSightings(deviceId: number, sightings: readonly TrackSighting[]): void {
    let byTrack = this.sightings.get(deviceId)
    if (byTrack === undefined) {
      byTrack = new Map()
      this.sightings.set(deviceId, byTrack)
    }
    let newest = 0
    for (const s of sightings) {
      byTrack.set(s.trackId, s)
      if (s.at > newest) newest = s.at
    }
    if (newest > 0) {
      for (const [id, s] of byTrack) if (newest - s.at > SIGHTING_MAX_AGE_MS) byTrack.delete(id)
    }
  }

  /** The last sighting of a track, when one is remembered. */
  sightingOf(deviceId: number, trackId: string): TrackSighting | undefined {
    return this.sightings.get(deviceId)?.get(trackId)
  }

  /**
   * A live track ended because its session closed. Opens a hold when its last
   * sighting was still, in a zone, of a class this path owns, and no registry
   * entry already stands over it. Returns whether one opened.
   */
  open(input: HoldOpenInput): boolean {
    const { deviceId, trackId } = input
    const byTrack = this.sightings.get(deviceId)
    const sighting = byTrack?.get(trackId)
    if (sighting === undefined) return false
    byTrack?.delete(trackId)
    if (!sighting.still) return false
    if (input.zones.length === 0) return false
    const cls = normaliseStationaryClass(sighting.className)
    if (input.excludedClasses.has(sighting.className) || input.excludedClasses.has(cls)) {
      return false
    }
    if (overlapsSameClass(cls, sighting.bbox, input.entries, input.associationIou)) return false
    let held = this.holds.get(deviceId)
    if (held === undefined) {
      held = new Map()
      this.holds.set(deviceId, held)
    }
    const id = `held:${trackId}`
    if (held.has(id) || held.size >= MAX_HELD_PER_DEVICE) return false
    held.set(id, {
      id,
      trackId,
      className: sighting.className,
      bbox: sighting.bbox,
      frameWidth: sighting.frameWidth,
      frameHeight: sighting.frameHeight,
      watchedMs: 0,
      absentReads: 0,
      firstAbsentAt: 0,
      lastBlindLogAt: 0,
    })
    this.logger.info('occupancy hold born — a still subject in a zone ended with its session', {
      tags: { deviceId },
      meta: {
        deviceId,
        heldId: id,
        trackId,
        className: sighting.className,
        zones: input.zones,
        bbox: sighting.bbox,
      },
    })
    return true
  }

  /** Advance every hold of this camera by one frame and release what is due. */
  step(input: HoldStepInput): readonly { id: string; reason: HoldReleaseReason }[] {
    const { deviceId, timestamp } = input
    const known = this.lastFrameAt.get(deviceId)
    if (known === undefined || timestamp > known) this.lastFrameAt.set(deviceId, timestamp)
    const delta =
      known === undefined ? 0 : Math.max(0, Math.min(timestamp - known, WATCHED_GAP_CAP_MS))
    const held = this.holds.get(deviceId)
    const released: { id: string; reason: HoldReleaseReason }[] = []
    if (held === undefined) return released
    const ttl = input.ttlMs ?? ENTRY_TTL_MS
    const read =
      input.read !== undefined && input.read.timestamp === timestamp ? input.read : undefined
    for (const h of [...held.values()]) {
      h.watchedMs += delta
      const cls = normaliseStationaryClass(h.className)
      let reason: HoldReleaseReason | undefined
      if (overlapsSameClass(cls, h.bbox, input.entries, input.associationIou)) {
        reason = 'entry-handoff'
      } else if (overlapsSameClass(cls, h.bbox, input.tracked, input.associationIou)) {
        reason = 'track-resumed'
      } else if (h.watchedMs >= ttl) {
        reason = 'ttl'
      } else if (read !== undefined && this.absenceConfirmed(deviceId, h, read, input)) {
        reason = 'confirmed-absence'
      }
      if (reason === undefined) continue
      held.delete(h.id)
      released.push({ id: h.id, reason })
      this.logger.info('occupancy hold released', {
        tags: { deviceId },
        meta: {
          deviceId,
          heldId: h.id,
          trackId: h.trackId,
          reason,
          watchedMs: h.watchedMs,
          absentReads: h.absentReads,
        },
      })
    }
    if (held.size === 0) this.holds.delete(deviceId)
    return released
  }

  /** The holds counting for this camera right now. */
  list(deviceId: number): readonly HeldCandidate[] {
    const held = this.holds.get(deviceId)
    return held === undefined ? [] : [...held.values()]
  }

  /**
   * The holds as occupancy rows, zoned through the same engine and bar as a
   * parked entry. `standing`: they are the census, present and not going
   * anywhere.
   */
  asTracked(
    deviceId: number,
    zones: readonly Zone[],
    minOverlap: number,
  ): readonly {
    readonly trackId: string
    readonly className: string
    readonly zones: readonly string[]
    readonly standing: true
  }[] {
    return this.list(deviceId).map((h) => ({
      trackId: h.id,
      className: h.className,
      zones: computeStationaryEntryZones(h, zones, minOverlap),
      standing: true as const,
    }))
  }

  private absenceConfirmed(
    deviceId: number,
    h: HoldState,
    read: StationaryFrameRead,
    input: HoldStepInput,
  ): boolean {
    const blind = blindReadReason(read, h.className)
    if (blind !== undefined) {
      // A blind read says nothing: it neither counts nor resets (D49).
      if (read.timestamp - h.lastBlindLogAt >= BLIND_LOG_EVERY_MS) {
        h.lastBlindLogAt = read.timestamp
        this.logger.info('absence read ignored: blind', {
          tags: { deviceId },
          meta: { deviceId, heldId: h.id, reason: blind },
        })
      }
      return false
    }
    const boxes = read.boxesByClass.get(normaliseStationaryClass(h.className)) ?? []
    const present = boxes.some((b) => iou(h.bbox, b) >= input.associationIou)
    if (present) {
      // The spot was read and something is there: the count of absences starts over.
      h.absentReads = 0
      return false
    }
    if (h.absentReads === 0) {
      h.absentReads = 1
      h.firstAbsentAt = read.timestamp
      return false
    }
    if (read.timestamp - h.firstAbsentAt < ABSENCE_MIN_GAP_MS) return false
    h.absentReads += 1
    return h.absentReads >= ABSENCE_READS_REQUIRED
  }
}

function overlapsSameClass(
  cls: string,
  bbox: StationaryBbox,
  others: readonly { readonly className: string; readonly bbox: StationaryBbox }[],
  associationIou: number,
): boolean {
  return others.some(
    (o) => normaliseStationaryClass(o.className) === cls && iou(bbox, o.bbox) >= associationIou,
  )
}
