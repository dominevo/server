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
 * A VEHICLE that ends still, inside a zone, becomes a HELD candidate that
 * counts next to the registry's entries (a person is never held: promoting or
 * holding one is a blinding decision, D683 — a still subject is the
 * parked-object registry's business, and only the registry's vehicle census
 * has the evidence to back it). It is released only by
 *  - `entry-handoff`: a registry entry of its class was born over it (silent:
 *    the entry counts instead, so the total does not move);
 *  - `track-resumed`: a live track of its class associates with it (the track
 *    counts itself);
 *  - `confirmed-absence`: {@link ABSENCE_READS_REQUIRED} reads of the spot that
 *    saw nothing there, at least {@link ABSENCE_MIN_GAP_MS} apart, none of them
 *    BLIND (`blindReadReason`);
 *  - `ttl`: the registry's own watched-time TTL, so a hold is never forever.
 *
 * ## Timing
 *
 * The hold is registered SYNCHRONOUSLY by {@link OccupancyHolds.closeTrack}:
 * the zones, bars and class set it needs were noted by the last
 * {@link OccupancyHolds.frame}, so nothing awaits between the live track
 * leaving the tracked list and the hold counting.
 */
import type { IScopedLogger, Zone } from '@dominevo/types'
import { iou, normaliseStationaryClass } from './stationary-match.js'
import { blindReadReason, type StationaryFrameRead } from './stationary-frame-read.js'
import {
  DEPARTURE_CONFIRM_MIN_GAP_MS,
  ENTRY_TTL_MS,
  WATCHED_GAP_CAP_MS,
  type StationaryBbox,
} from './stationary-types.js'
import { computeStationaryEntryZones } from './stationary-zones.js'

/** Absence reads needed before a hold lets go (D49: one read never destroys). */
export const ABSENCE_READS_REQUIRED = 2

/**
 * The least time between the two absence reads. Reuses the registry's own
 * departure-confirmation gap: at the 6-8 fps this pipeline runs, 3 s is 18-24
 * frames, so the two reads cannot be neighbouring frames of one optical event
 * (the failure D279 measured), and an occluder crossing the spot has left it.
 */
export const ABSENCE_MIN_GAP_MS = DEPARTURE_CONFIRM_MIN_GAP_MS

/** The macro-classes a hold covers: the registry's vehicle census. */
const HELD_CLASSES: ReadonlySet<string> = new Set(['vehicle'])

/** Per-device cap, so a noisy camera cannot grow the map without bound. */
const MAX_HELD_PER_DEVICE = 16
/** A sighting nobody closed within this long is forgotten. */
const SIGHTING_MAX_AGE_MS = 60 * 60_000
/** A blind-read line per hold at most this often (observed time). */
const BLIND_LOG_EVERY_MS = 30_000

export type HoldReleaseReason =
  | 'entry-handoff'
  | 'track-resumed'
  | 'confirmed-absence'
  | 'ttl'
  | 'bridge-ttl'

/**
 * Backstop for a hold opened at tracklet expiry whose TrackStore close never
 * arrives: the close follows within about 30 s, so this is that window plus a
 * generous margin. Observed (watched) time, like the registry TTL.
 */
export const BRIDGE_TTL_MS = 90_000

/** Why a closed track opened no hold (`opened` is the only success). */
export type HoldOpenOutcome =
  | 'opened'
  | 'no-sighting'
  | 'no-context'
  | 'not-still'
  | 'no-zone'
  | 'class-not-held'
  | 'entry-overlap'
  | 'duplicate'
  | 'cap'

/** What opened a hold: the TrackStore close, or the tracklet going silent. */
export type HoldOpenTrigger = 'track-closed' | 'tracklet-expired'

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

/** A held candidate as one occupancy row — the census, present and standing. */
export interface OccupancyHoldRow {
  readonly trackId: string
  readonly className: string
  readonly zones: readonly string[]
  readonly standing: true
}

interface HoldState extends HeldCandidate {
  watchedMs: number
  /** Opened at tracklet expiry; absence reads do not count until the close. */
  awaitingClose: boolean
  absentReads: number
  firstAbsentAt: number
  lastBlindLogAt: number
}

export interface HoldBox {
  readonly className: string
  readonly bbox: StationaryBbox
}

/** One live track of a frame, as the holds read it. */
export interface HoldTrackedInput extends HoldBox {
  readonly trackId: string
  /** The tracker's stillness verdict is `idle`. */
  readonly still: boolean
  /** A real detection matched it this frame (a coasting box is not a sighting). */
  readonly sighted: boolean
}

export interface HoldFrameInput {
  readonly deviceId: number
  readonly timestamp: number
  readonly frameWidth: number
  readonly frameHeight: number
  /** This frame's live tracks. */
  readonly tracked: readonly HoldTrackedInput[]
  /** The registry's entries now. */
  readonly entries: readonly HoldBox[]
  /** The detector read of this frame, when the gate produced one for it. */
  readonly read: StationaryFrameRead | undefined
  readonly zones: readonly Zone[]
  readonly minOverlap: number
  /** The IoU at which a box is "the same subject" (the registry's wake bar). */
  readonly associationIou: number
  /** Watched-time TTL for this camera; the registry's when absent. */
  readonly ttlMs?: number
}

/** What the last frame told the holds about this camera. */
interface DeviceContext {
  readonly zones: readonly Zone[]
  readonly minOverlap: number
  readonly associationIou: number
}

export class OccupancyHolds {
  private readonly sightings = new Map<number, Map<string, TrackSighting>>()
  private readonly holds = new Map<number, Map<string, HoldState>>()
  private readonly lastFrameAt = new Map<number, number>()
  /** The track ids the previous frame's tracker output carried, per camera. */
  private readonly lastTrackedIds = new Map<number, ReadonlySet<string>>()
  private readonly contexts = new Map<number, DeviceContext>()

  constructor(private readonly logger: IScopedLogger) {}

  /** Forget everything about a camera that was removed or switched off. */
  forgetDevice(deviceId: number): void {
    this.sightings.delete(deviceId)
    this.holds.delete(deviceId)
    this.lastFrameAt.delete(deviceId)
    this.lastTrackedIds.delete(deviceId)
    this.contexts.delete(deviceId)
  }

  /**
   * One processed frame: remember the sightings and the camera's zones, release
   * what is due, and return the holds that still count.
   */
  frame(input: HoldFrameInput): readonly OccupancyHoldRow[] {
    const { deviceId } = input
    this.contexts.set(deviceId, {
      zones: input.zones,
      minOverlap: input.minOverlap,
      associationIou: input.associationIou,
    })
    this.noteSightings(
      deviceId,
      input.tracked
        .filter((t) => t.sighted)
        .map((t) => ({
          trackId: t.trackId,
          className: t.className,
          bbox: { ...t.bbox },
          frameWidth: input.frameWidth,
          frameHeight: input.frameHeight,
          still: t.still,
          at: input.timestamp,
        })),
    )
    this.openForExpired(input)
    this.step(input)
    return this.list(deviceId).map((h) => ({
      trackId: h.id,
      className: h.className,
      zones: computeStationaryEntryZones(h, input.zones, input.minOverlap),
      standing: true as const,
    }))
  }

  /**
   * A live track closed. Registers a hold NOW (no await) when its last
   * sighting was still, in a zone, a vehicle, and no registry entry already
   * stands over it. Every refusal is logged with its reason.
   */
  closeTrack(deviceId: number, trackId: string, entries: readonly HoldBox[]): HoldOpenOutcome {
    const bridged = this.holds.get(deviceId)?.get(`held:${trackId}`)
    if (bridged?.awaitingClose === true) {
      // The close of a hold opened at expiry: from here the #923 rules apply,
      // with the absence counter starting at zero.
      bridged.awaitingClose = false
      bridged.absentReads = 0
      bridged.firstAbsentAt = 0
      this.logger.info('occupancy hold bridged to close', {
        tags: { deviceId },
        meta: {
          deviceId,
          heldId: bridged.id,
          trackId,
          from: 'tracklet-expired',
          to: 'bridged-to-close',
          watchedMs: bridged.watchedMs,
        },
      })
      return 'duplicate'
    }
    return this.openLogged(deviceId, trackId, entries, 'track-closed')
  }

  private openLogged(
    deviceId: number,
    trackId: string,
    entries: readonly HoldBox[],
    trigger: HoldOpenTrigger,
  ): HoldOpenOutcome {
    const outcome = this.tryOpen(deviceId, trackId, entries, trigger)
    if (outcome !== 'opened') {
      const level = outcome === 'cap' ? 'warn' : 'debug'
      this.logger[level]('occupancy hold not opened', {
        tags: { deviceId },
        meta: { deviceId, trackId, reason: outcome, trigger },
      })
    }
    return outcome
  }

  /**
   * A tracklet that dropped out of the tracker's output since the previous
   * frame went silent past its coast budget; the TrackStore closes the track
   * only ~30 s later, and a zone count of 0 that long is a false "free" edge
   * (planning#931). Its last REAL sighting (a coasting box is none) decides
   * the hold, by the same rule as a close. Identity is untouched: the hold is
   * a count, never a track.
   */
  private openForExpired(input: HoldFrameInput): void {
    const { deviceId } = input
    const now = new Set(input.tracked.map((t) => t.trackId))
    const previous = this.lastTrackedIds.get(deviceId)
    this.lastTrackedIds.set(deviceId, now)
    if (previous === undefined) return
    const byTrack = this.sightings.get(deviceId)
    if (byTrack === undefined) return
    for (const id of previous) {
      if (now.has(id) || !byTrack.has(id)) continue
      this.openLogged(deviceId, id, input.entries, 'tracklet-expired')
    }
  }

  /** The holds counting for this camera right now. */
  list(deviceId: number): readonly HeldCandidate[] {
    const held = this.holds.get(deviceId)
    return held === undefined ? [] : [...held.values()]
  }

  private noteSightings(deviceId: number, sightings: readonly TrackSighting[]): void {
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

  private tryOpen(
    deviceId: number,
    trackId: string,
    entries: readonly HoldBox[],
    trigger: HoldOpenTrigger,
  ): HoldOpenOutcome {
    const byTrack = this.sightings.get(deviceId)
    const sighting = byTrack?.get(trackId)
    if (this.holds.get(deviceId)?.has(`held:${trackId}`) === true) return 'duplicate'
    if (sighting === undefined) return 'no-sighting'
    byTrack?.delete(trackId)
    const ctx = this.contexts.get(deviceId)
    if (ctx === undefined) return 'no-context'
    if (!sighting.still) return 'not-still'
    const zones = computeStationaryEntryZones(sighting, ctx.zones, ctx.minOverlap)
    if (zones.length === 0) return 'no-zone'
    const cls = normaliseStationaryClass(sighting.className)
    if (!HELD_CLASSES.has(cls)) return 'class-not-held'
    if (overlapsSameClass(cls, sighting.bbox, entries, ctx.associationIou)) return 'entry-overlap'
    let held = this.holds.get(deviceId)
    if (held === undefined) {
      held = new Map()
      this.holds.set(deviceId, held)
    }
    const id = `held:${trackId}`
    if (held.has(id)) return 'duplicate'
    if (held.size >= MAX_HELD_PER_DEVICE) return 'cap'
    held.set(id, {
      id,
      trackId,
      className: sighting.className,
      bbox: sighting.bbox,
      frameWidth: sighting.frameWidth,
      frameHeight: sighting.frameHeight,
      watchedMs: 0,
      awaitingClose: trigger === 'tracklet-expired',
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
        trigger,
        className: sighting.className,
        zones,
        bbox: sighting.bbox,
      },
    })
    return 'opened'
  }

  /** Advance every hold of this camera by one frame and release what is due. */
  private step(input: HoldFrameInput): void {
    const { deviceId, timestamp } = input
    const known = this.lastFrameAt.get(deviceId)
    if (known === undefined || timestamp > known) this.lastFrameAt.set(deviceId, timestamp)
    const delta =
      known === undefined ? 0 : Math.max(0, Math.min(timestamp - known, WATCHED_GAP_CAP_MS))
    const held = this.holds.get(deviceId)
    if (held === undefined) return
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
      } else if (h.awaitingClose) {
        // Bridging expiry to close: absence reads are not counted (planning#931).
        if (h.watchedMs >= BRIDGE_TTL_MS) reason = 'bridge-ttl'
      } else if (read !== undefined && this.absenceConfirmed(deviceId, h, read, input)) {
        reason = 'confirmed-absence'
      }
      if (reason === undefined) continue
      held.delete(h.id)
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
  }

  private absenceConfirmed(
    deviceId: number,
    h: HoldState,
    read: StationaryFrameRead,
    input: HoldFrameInput,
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
  others: readonly HoldBox[],
  associationIou: number,
): boolean {
  return others.some(
    (o) => normaliseStationaryClass(o.className) === cls && iou(bbox, o.bbox) >= associationIou,
  )
}
