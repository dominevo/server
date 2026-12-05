/**
 * A subject that was in a zone stays COUNTED until a confirmed absence
 * (planning#923, cam 617, 2026-12-04).
 *
 * A car arrived and counted; its on-motion session closed 50 s later and ended
 * the live track; the next session ran on a weaker model that read nothing —
 * not even the two cars already parked — so the zone fell to 0 and a false
 * "free" edge fired. Eleven minutes later the registry entry was born and a
 * second "occupied" fired. These specs drive the same sequence through the
 * hold and the real snapshot arithmetic, and count the edges.
 */
import type { IScopedLogger, LogTags, Zone } from '@dominevo/types'
import { describe, expect, it } from 'vitest'

import { computeSnapshot } from '../../../zone-analytics-provider.js'
import {
  ABSENCE_MIN_GAP_MS,
  BRIDGE_TTL_MS,
  OccupancyHolds,
  type HoldOpenOutcome,
} from '../occupancy-hold.js'
import { buildStationaryFrameRead } from '../stationary-frame-read.js'
import { ENTRY_TTL_MS, type StationaryBbox, type StationaryEntry } from '../stationary-types.js'
import { computeStationaryEntryZones } from '../stationary-zones.js'

const DEV = 617
const W = 1920
const H = 1080
const T0 = 1_789_000_000_000
const ASSOC = 0.1
const MIN_OVERLAP = 0.3

const SPOT_ZONE: Zone = {
  id: 'z-spot',
  name: 'Spot',
  kind: 'polygon',
  color: '#3b82f6',
  polygon: [
    { x: 0.05, y: 0.2 },
    { x: 0.5, y: 0.2 },
    { x: 0.5, y: 0.9 },
    { x: 0.05, y: 0.9 },
  ],
}
const CAR: StationaryBbox = { x: 200, y: 300, w: 400, h: 300 }
const OTHER_A: StationaryBbox = { x: 1200, y: 300, w: 300, h: 250 }
const OTHER_B: StationaryBbox = { x: 1550, y: 300, w: 300, h: 250 }

interface LogLine {
  readonly level: string
  readonly message: string
  readonly meta: Record<string, unknown>
  readonly tags: LogTags | undefined
}

function recordingLogger(lines: LogLine[]): IScopedLogger {
  const write =
    (level: string) =>
    (message: string, extras?: { meta?: Record<string, unknown>; tags?: LogTags }): void => {
      lines.push({ level, message, meta: extras?.meta ?? {}, tags: extras?.tags })
    }
  const logger: IScopedLogger = {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function entry(id: string, bbox: StationaryBbox): StationaryEntry {
  return {
    id,
    deviceId: DEV,
    className: 'vehicle',
    bbox,
    frameWidth: W,
    frameHeight: H,
    firstSeenAt: T0,
    becameStationaryAt: T0,
    lastConfirmedAt: T0,
  }
}

const TRACK_ID = 'tn274dkwgm'

interface LiveTrack {
  readonly trackId?: string
  readonly className: string
  readonly bbox: StationaryBbox
  readonly still?: boolean
  readonly sighted?: boolean
}

interface FrameArgs {
  readonly at: number
  readonly entries?: readonly StationaryEntry[]
  readonly detections?: readonly StationaryBbox[]
  readonly tracked?: readonly LiveTrack[]
}

/** The harness: the hold manager, a count series for the zone, and its edges. */
function scene(): {
  readonly holds: OccupancyHolds
  readonly lines: LogLine[]
  readonly counts: number[]
  frame(input: FrameArgs): void
  /** The car, live and still, on one frame (the sighting the close reads). */
  live(at: number, over?: Partial<LiveTrack>): void
  /** The live track closed — the close hook of the pipeline. */
  close(entries?: readonly StationaryEntry[], trackId?: string): HoldOpenOutcome
  edges(): { occupied: number; free: number }
} {
  const lines: LogLine[] = []
  const holds = new OccupancyHolds(recordingLogger(lines))
  const counts: number[] = []
  const frame = ({ at, entries = [], detections = [], tracked = [] }: FrameArgs): void => {
    const views = entries.map((e) => ({ className: e.className, bbox: e.bbox }))
    const heldRows = holds.frame({
      deviceId: DEV,
      timestamp: at,
      frameWidth: W,
      frameHeight: H,
      tracked: tracked.map((t, i) => ({
        trackId: t.trackId ?? `t${i}`,
        className: t.className,
        bbox: t.bbox,
        still: t.still ?? true,
        sighted: t.sighted ?? true,
      })),
      entries: views,
      read: buildStationaryFrameRead(
        at,
        entries,
        detections.map((bbox) => ({ bbox, className: 'vehicle' })),
      ),
      zones: [SPOT_ZONE],
      minOverlap: MIN_OVERLAP,
      associationIou: ASSOC,
    })
    const rows = [
      ...tracked.map((t, i) => ({
        trackId: t.trackId ?? `t${i}`,
        className: t.className,
        zones: computeStationaryEntryZones(
          { bbox: t.bbox, frameWidth: W, frameHeight: H },
          [SPOT_ZONE],
          MIN_OVERLAP,
        ),
      })),
      ...entries.map((e) => ({
        trackId: `stationary:${e.id}`,
        className: e.className,
        zones: computeStationaryEntryZones(e, [SPOT_ZONE], MIN_OVERLAP),
        standing: true,
      })),
      ...heldRows,
    ]
    const snap = computeSnapshot({
      deviceId: DEV,
      timestamp: at,
      frameWidth: W,
      frameHeight: H,
      tracked: rows,
      zones: [SPOT_ZONE],
    })
    counts.push(snap.zones.find((z) => z.zoneId === SPOT_ZONE.id)?.totalObjects ?? 0)
  }
  return {
    holds,
    lines,
    counts,
    frame,
    live(at, over = {}) {
      frame({
        at,
        detections: [CAR],
        tracked: [{ trackId: TRACK_ID, className: 'vehicle', bbox: CAR, ...over }],
      })
    },
    close(entries = [], trackId = TRACK_ID) {
      return holds.closeTrack(
        DEV,
        trackId,
        entries.map((e) => ({ className: e.className, bbox: e.bbox })),
      )
    },
    edges() {
      let occupied = 0
      let free = 0
      // The car counted live before the session closed: the series starts occupied.
      let prev = 1
      for (const c of counts) {
        if (prev === 0 && c > 0) occupied += 1
        if (prev > 0 && c === 0) free += 1
        prev = c
      }
      return { occupied, free }
    },
  }
}

const KNOWN = [entry('14a62193', OTHER_A), entry('4d9986b5', OTHER_B)]

describe('occupancy hold — planning#923', () => {
  it('cam 617: a blind session after the close, then an entry born at the spot — no free edge, no second occupied edge', () => {
    const s = scene()
    s.live(T0)
    expect(s.close()).toBe('opened')
    // The weaker model on the other node: nothing detected, not even the two
    // parked cars (no-same-class-detection), for 40 s of observed time.
    for (let t = 0; t <= 40_000; t += 1_000) s.frame({ at: T0 + 240_000 + t, entries: KNOWN })
    // 11 minutes later the entry is born from evidence, over the spot.
    for (let t = 0; t <= 5_000; t += 1_000) {
      s.frame({
        at: T0 + 900_000 + t,
        entries: [...KNOWN, entry('2bd4fb28', CAR)],
        detections: [OTHER_A, OTHER_B, CAR],
      })
    }
    expect(Math.min(...s.counts)).toBe(1)
    expect(s.edges()).toEqual({ occupied: 0, free: 0 })
    expect(s.holds.list(DEV)).toEqual([])
    const released = s.lines.find((l) => l.message === 'occupancy hold released')
    expect(released?.meta['reason']).toBe('entry-handoff')
    expect(released?.tags).toEqual({ deviceId: DEV })
    const blind = s.lines.find((l) => l.message === 'absence read ignored: blind')
    expect(String(blind?.meta['reason'])).toContain('no-same-class-detection')
    expect(blind?.tags).toEqual({ deviceId: DEV })
    const born = s.lines.find((l) => l.message.startsWith('occupancy hold born'))
    expect(born?.meta['trackId']).toBe('tn274dkwgm')
    expect(born?.meta['zones']).toEqual([SPOT_ZONE.id])
    expect(born?.tags).toEqual({ deviceId: DEV })
  })

  it('a real departure: two non-blind empty reads, properly spaced, make one free edge', () => {
    const s = scene()
    s.live(T0)
    expect(s.close()).toBe('opened')
    const seen = { entries: KNOWN, detections: [OTHER_A, OTHER_B] }
    // One read of the empty spot is not a departure.
    s.frame({ at: T0 + 10_000, ...seen })
    expect(s.counts.at(-1)).toBe(1)
    // A second one too close to the first is the same optical event.
    s.frame({ at: T0 + 10_000 + ABSENCE_MIN_GAP_MS - 1_000, ...seen })
    expect(s.counts.at(-1)).toBe(1)
    // Properly spaced: confirmed.
    s.frame({ at: T0 + 10_000 + ABSENCE_MIN_GAP_MS, ...seen })
    expect(s.counts.at(-1)).toBe(0)
    expect(s.edges()).toEqual({ occupied: 0, free: 1 })
    expect(s.lines.find((l) => l.message === 'occupancy hold released')?.meta['reason']).toBe(
      'confirmed-absence',
    )
  })

  it('a blind read between two absences does not count and does not reset', () => {
    const s = scene()
    s.live(T0)
    s.close()
    const seen = { entries: KNOWN, detections: [OTHER_A, OTHER_B] }
    s.frame({ at: T0 + 10_000, ...seen })
    s.frame({ at: T0 + 12_000, entries: KNOWN })
    s.frame({ at: T0 + 14_000, entries: KNOWN })
    expect(s.counts.at(-1)).toBe(1)
    s.frame({ at: T0 + 10_000 + ABSENCE_MIN_GAP_MS, ...seen })
    expect(s.counts.at(-1)).toBe(0)
  })

  it('a live track that associates with the hold releases it and counts itself once', () => {
    const s = scene()
    s.live(T0)
    s.close()
    s.frame({ at: T0 + 5_000, entries: KNOWN, tracked: [{ className: 'vehicle', bbox: CAR }] })
    expect(s.counts.at(-1)).toBe(1)
    expect(s.holds.list(DEV)).toEqual([])
    expect(s.lines.find((l) => l.message === 'occupancy hold released')?.meta['reason']).toBe(
      'track-resumed',
    )
  })

  it('a passing car — moving when its session closed — creates no hold', () => {
    const s = scene()
    s.live(T0, { still: false })
    expect(s.close()).toBe('not-still')
    s.frame({ at: T0 + 10_000, entries: KNOWN, detections: [OTHER_A, OTHER_B] })
    expect(s.counts.at(-1)).toBe(0)
    expect(s.lines.some((l) => l.message.startsWith('occupancy hold born'))).toBe(false)
  })

  it('a still subject outside every zone creates no hold', () => {
    const s = scene()
    s.live(T0, { bbox: OTHER_A })
    expect(s.close()).toBe('no-zone')
  })

  it('the TTL cap releases a hold no read could settle', () => {
    const s = scene()
    s.live(T0)
    s.close()
    // Blind all the way: absence can never confirm, only the cap can let go.
    for (let t = 0; t <= ENTRY_TTL_MS + 20_000; t += 5_000) {
      s.frame({ at: T0 + t, entries: KNOWN })
    }
    expect(s.counts.at(-1)).toBe(0)
    expect(s.lines.find((l) => l.message === 'occupancy hold released')?.meta['reason']).toBe('ttl')
  })

  it('a camera with no parked entry: a weak model that returns nothing is blind, only the TTL releases', () => {
    const s = scene()
    s.live(T0)
    s.close([])
    for (let t = 5_000; t <= 60_000; t += 5_000) s.frame({ at: T0 + t })
    expect(s.counts.at(-1)).toBe(1)
    expect(Math.min(...s.counts.slice(1))).toBe(1)
    expect(s.lines.some((l) => l.message === 'absence read ignored: blind')).toBe(true)
    for (let t = 65_000; t <= ENTRY_TTL_MS + 20_000; t += 5_000) s.frame({ at: T0 + t })
    expect(s.counts.at(-1)).toBe(0)
    expect(s.lines.find((l) => l.message === 'occupancy hold released')?.meta['reason']).toBe('ttl')
  })

  it('a camera with no parked entry: other boxes seen but not the spot, twice and spaced, is one free edge', () => {
    const s = scene()
    s.live(T0)
    s.close([])
    s.frame({ at: T0 + 10_000, detections: [OTHER_A] })
    expect(s.counts.at(-1)).toBe(1)
    s.frame({ at: T0 + 10_000 + ABSENCE_MIN_GAP_MS, detections: [OTHER_A] })
    expect(s.counts.at(-1)).toBe(0)
    expect(s.edges()).toEqual({ occupied: 0, free: 1 })
  })

  it('wiring: close then the very next frame, then a later blind frame, never counts 0', () => {
    const s = scene()
    // The car counted live; the track closes between two frames.
    s.live(T0)
    s.live(T0 + 1_000)
    expect(s.close(KNOWN)).toBe('opened')
    // The first frame after the close, with the live track already gone.
    s.frame({ at: T0 + 2_000, entries: KNOWN })
    // A later session reading nothing at all.
    s.frame({ at: T0 + 30_000, entries: KNOWN })
    expect(s.counts).toEqual([1, 1, 1, 1])
    expect(s.edges()).toEqual({ occupied: 0, free: 0 })
  })

  it('a coasting frame is no sighting: a closed track only counts when it was seen for real', () => {
    const s = scene()
    s.frame({
      at: T0,
      tracked: [{ trackId: TRACK_ID, className: 'vehicle', bbox: CAR, sighted: false }],
    })
    expect(s.close()).toBe('no-sighting')
  })

  it('an idle person in a zone at close gets no hold', () => {
    const s = scene()
    s.live(T0, { className: 'person' })
    expect(s.close()).toBe('class-not-held')
    s.frame({ at: T0 + 10_000, entries: KNOWN, detections: [OTHER_A, OTHER_B] })
    expect(s.counts.at(-1)).toBe(0)
    expect(s.holds.list(DEV)).toEqual([])
  })

  it('every refusal is logged with the device tag and a reason', () => {
    const s = scene()
    s.live(T0)
    // A registry entry already stands over the spot.
    expect(s.close([entry('2bd4fb28', CAR)])).toBe('entry-overlap')
    expect(s.close([], 'never-seen')).toBe('no-sighting')
    const refused = s.lines.filter((l) => l.message === 'occupancy hold not opened')
    expect(refused.map((l) => l.meta['reason'])).toEqual(['entry-overlap', 'no-sighting'])
    expect(refused.every((l) => l.tags?.['deviceId'] === DEV)).toBe(true)
  })

  it('forgetting a device drops its holds and sightings', () => {
    const s = scene()
    s.live(T0)
    s.close()
    expect(s.holds.list(DEV)).toHaveLength(1)
    s.holds.forgetDevice(DEV)
    expect(s.holds.list(DEV)).toEqual([])
    expect(s.close()).toBe('no-sighting')
  })

  describe('a hold opened at tracklet expiry bridges expiry to the store close (planning#931)', () => {
    const COASTING = [{ trackId: TRACK_ID, className: 'vehicle', bbox: CAR, sighted: false }]
    const SEEN = [OTHER_A, OTHER_B]
    // Every frame carries other boxes: each one is a non-blind EMPTY read of the spot.
    const bridgeScenario = (entries: readonly StationaryEntry[]): void => {
      const s = scene()
      s.live(T0)
      s.live(T0 + 1_000)
      s.frame({ at: T0 + 2_000, tracked: COASTING, entries, detections: SEEN })
      // Expired: gone from the tracker output; the store has not closed it.
      for (let t = 4_000; t <= 34_000; t += 1_000) {
        s.frame({ at: T0 + t, entries, detections: SEEN })
      }
      expect(s.holds.list(DEV)).toHaveLength(1)
      expect(Math.min(...s.counts)).toBe(1)
      expect(s.edges()).toEqual({ occupied: 0, free: 0 })
      const born = s.lines.find((l) => l.message.startsWith('occupancy hold born'))
      expect(born?.meta['trigger']).toBe('tracklet-expired')
      expect(born?.tags).toEqual({ deviceId: DEV })
      // The store close arrives: the hold continues, counter at zero.
      expect(s.close(entries)).toBe('duplicate')
      const bridged = s.lines.find((l) => l.message === 'occupancy hold bridged to close')
      expect(bridged?.meta['to']).toBe('bridged-to-close')
      expect(bridged?.tags).toEqual({ deviceId: DEV })
      s.frame({ at: T0 + 35_000, entries, detections: SEEN })
      expect(s.counts.at(-1)).toBe(1)
      s.frame({ at: T0 + 35_000 + ABSENCE_MIN_GAP_MS, entries, detections: SEEN })
      expect(s.counts.at(-1)).toBe(0)
      expect(s.edges()).toEqual({ occupied: 0, free: 1 })
      expect(s.lines.find((l) => l.message === 'occupancy hold released')?.meta['reason']).toBe(
        'confirmed-absence',
      )
    }

    it('the issue case: no registry entry, other boxes on every frame, no free edge until the close', () => {
      bridgeScenario([])
    })

    it('with known registry entries too', () => {
      bridgeScenario(KNOWN)
    })

    it('the TTL backstop releases the hold if the close never comes', () => {
      const s = scene()
      s.live(T0)
      s.frame({ at: T0 + 1_000, entries: KNOWN, detections: SEEN })
      for (let t = 2_000; t <= BRIDGE_TTL_MS - 2_000; t += 2_000) {
        s.frame({ at: T0 + t, entries: KNOWN, detections: SEEN })
      }
      expect(s.counts.at(-1)).toBe(1)
      s.frame({ at: T0 + BRIDGE_TTL_MS + 2_000, entries: KNOWN, detections: SEEN })
      expect(s.counts.at(-1)).toBe(0)
      expect(s.lines.find((l) => l.message === 'occupancy hold released')?.meta['reason']).toBe(
        'bridge-ttl',
      )
    })

    it('a live track resuming over the bridged hold still releases it', () => {
      const s = scene()
      s.live(T0)
      s.frame({ at: T0 + 1_000, entries: KNOWN, detections: SEEN })
      s.frame({
        at: T0 + 5_000,
        entries: KNOWN,
        tracked: [{ trackId: 'other-id', className: 'vehicle', bbox: CAR }],
      })
      expect(s.holds.list(DEV)).toEqual([])
      expect(s.counts.at(-1)).toBe(1)
    })

    it('a moving car at expiry opens nothing: the free edge is unchanged', () => {
      const s = scene()
      s.live(T0, { still: false })
      s.frame({ at: T0 + 2_000, entries: KNOWN, detections: SEEN })
      s.frame({ at: T0 + 4_000, entries: KNOWN, detections: SEEN })
      expect(s.holds.list(DEV)).toEqual([])
      expect(s.edges()).toEqual({ occupied: 0, free: 1 })
      const refused = s.lines.find((l) => l.message === 'occupancy hold not opened')
      expect(refused?.meta['reason']).toBe('not-still')
      expect(refused?.meta['trigger']).toBe('tracklet-expired')
      expect(refused?.tags).toEqual({ deviceId: DEV })
    })

    it('a coasting box alone is no sighting: no hold on expiry', () => {
      const s = scene()
      s.frame({ at: T0, tracked: COASTING, entries: KNOWN, detections: SEEN })
      s.frame({ at: T0 + 2_000, entries: KNOWN, detections: SEEN })
      expect(s.holds.list(DEV)).toEqual([])
    })
  })
})
