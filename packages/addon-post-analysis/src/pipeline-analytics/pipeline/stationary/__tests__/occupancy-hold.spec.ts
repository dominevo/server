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
import { ABSENCE_MIN_GAP_MS, OccupancyHolds, type TrackSighting } from '../occupancy-hold.js'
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

function sighting(over: Partial<TrackSighting> = {}): TrackSighting {
  return {
    trackId: 'tn274dkwgm',
    className: 'vehicle',
    bbox: CAR,
    frameWidth: W,
    frameHeight: H,
    still: true,
    at: T0,
    ...over,
  }
}

/** The harness: the hold manager, a count series for the zone, and its edges. */
function scene(): {
  readonly holds: OccupancyHolds
  readonly lines: LogLine[]
  readonly counts: number[]
  open(over?: Partial<TrackSighting>): boolean
  frame(input: {
    at: number
    entries?: readonly StationaryEntry[]
    detections?: readonly StationaryBbox[]
    tracked?: readonly { className: string; bbox: StationaryBbox }[]
  }): void
  edges(): { occupied: number; free: number }
} {
  const lines: LogLine[] = []
  const holds = new OccupancyHolds(recordingLogger(lines))
  const counts: number[] = []
  return {
    holds,
    lines,
    counts,
    open(over = {}) {
      const s = sighting(over)
      holds.noteSightings(DEV, [s])
      return holds.open({
        deviceId: DEV,
        trackId: s.trackId,
        zones: computeStationaryEntryZones(s, [SPOT_ZONE], MIN_OVERLAP),
        entries: [],
        associationIou: ASSOC,
        excludedClasses: new Set(),
      })
    },
    frame({ at, entries = [], detections = [], tracked = [] }) {
      const views = entries.map((e) => ({ id: e.id, className: e.className, bbox: e.bbox }))
      holds.step({
        deviceId: DEV,
        timestamp: at,
        entries: views,
        tracked,
        read: buildStationaryFrameRead(
          at,
          entries,
          detections.map((bbox) => ({ bbox, className: 'vehicle' })),
        ),
        associationIou: ASSOC,
      })
      const rows = [
        ...tracked.map((t, i) => ({
          trackId: `t${i}`,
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
        ...holds.asTracked(DEV, [SPOT_ZONE], MIN_OVERLAP),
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
    expect(s.open()).toBe(true)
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
    expect(s.open()).toBe(true)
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
    s.open()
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
    s.open()
    s.frame({ at: T0 + 5_000, entries: KNOWN, tracked: [{ className: 'vehicle', bbox: CAR }] })
    expect(s.counts.at(-1)).toBe(1)
    expect(s.holds.list(DEV)).toEqual([])
    expect(s.lines.find((l) => l.message === 'occupancy hold released')?.meta['reason']).toBe(
      'track-resumed',
    )
  })

  it('a passing car — moving when its session closed — creates no hold', () => {
    const s = scene()
    expect(s.open({ still: false })).toBe(false)
    s.frame({ at: T0 + 10_000, entries: KNOWN, detections: [OTHER_A, OTHER_B] })
    expect(s.counts.at(-1)).toBe(0)
    expect(s.lines.some((l) => l.message.startsWith('occupancy hold born'))).toBe(false)
  })

  it('a still subject outside every zone creates no hold', () => {
    const s = scene()
    expect(s.open({ bbox: OTHER_A })).toBe(false)
  })

  it('the TTL cap releases a hold no read could settle', () => {
    const s = scene()
    s.open()
    // Blind all the way: absence can never confirm, only the cap can let go.
    for (let t = 0; t <= ENTRY_TTL_MS + 20_000; t += 5_000) {
      s.frame({ at: T0 + t, entries: KNOWN })
    }
    expect(s.counts.at(-1)).toBe(0)
    expect(s.lines.find((l) => l.message === 'occupancy hold released')?.meta['reason']).toBe('ttl')
  })
})
