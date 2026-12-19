/**
 * planning#923 regression 2026-12-05 — camera 617, an oversize parked car drove
 * away at 16:06:27: its departing read was IoU 0.491, centre inside, in
 * warm-up, so no strike was armed and only the 300 s watched TTL retired the
 * entry (37 wall minutes). A departure strike is now armed by WITNESSED
 * movement (a moving same-class track), never by bare empty reads.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { IScopedLogger, LogTags } from '@dominevo/types'

import { makeAnalyticsRecordsNow, type FakeRecords } from '../../../__tests__/fake-records.js'
import { StationaryObjectRegistry } from '../stationary-registry.js'
import type { StationaryEntry } from '../stationary-types.js'
import { movingDetectionIndices } from '../witnessed-movement.js'

const DEV = 617
const T0 = 1_789_000_000_000
const TTL = 300_000
const W = 1920
const H = 1080
const PARKED = { x: 200, y: 100, w: 1100, h: 840 }
/** Overlaps the parked box (IoU ~0.57, below the strong bar), centre inside it. */
const PARTIAL = { x: 500, y: 100, w: 1100, h: 840 }
/** Another car elsewhere in the view. */
const OTHER = { x: 1500, y: 800, w: 120, h: 100 }

const entry: StationaryEntry = {
  id: '2bd4fb28',
  deviceId: DEV,
  className: 'vehicle',
  bbox: PARKED,
  frameWidth: W,
  frameHeight: H,
  firstSeenAt: T0 - 3_600_000,
  becameStationaryAt: T0 - 3_600_000,
  lastConfirmedAt: T0,
}

interface LogLine {
  readonly msg: string
  readonly ctx: { tags?: LogTags; meta?: Record<string, unknown> } | undefined
}

function capturingLogger(lines: LogLine[]): IScopedLogger {
  const push = (msg: string, ctx?: LogLine['ctx']): void => {
    lines.push({ msg, ctx })
  }
  const logger: IScopedLogger = {
    debug: push,
    info: push,
    warn: push,
    error: push,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

type Box = { x: number; y: number; w: number; h: number }

function frame(
  reg: StationaryObjectRegistry,
  at: number,
  boxes: readonly Box[],
  moving: readonly number[] = [],
): void {
  reg.noteFrame(DEV, at)
  const res = reg.filter({
    deviceId: DEV,
    detections: boxes.map((bbox) => ({ bbox, className: 'vehicle' })),
    frameWidth: W,
    frameHeight: H,
    timestamp: at,
    movingIndices: new Set(moving),
  })
  reg.applyFrameOutcome({
    deviceId: DEV,
    confirmed: res.confirmed,
    woken: res.woken,
    timestamp: at,
  })
}

describe('a witnessed departure of an oversize parked car (planning#923)', () => {
  let world: FakeRecords
  let reg: StationaryObjectRegistry
  let lines: LogLine[]

  beforeEach(async () => {
    world = makeAnalyticsRecordsNow()
    lines = []
    reg = new StationaryObjectRegistry({
      records: world.records,
      logger: capturingLogger(lines),
      entryTtlMs: TTL,
    })
    await reg.promote(entry)
    // Session running: confirmed-strong reads of the parked car.
    for (let t = 0; t < 10_000; t += 1_000) frame(reg, T0 + t, [PARKED, OTHER])
  })

  it('a: a moving partial read arms, then the empty spot retires it far below the TTL', () => {
    // A new short session (gap > session gap) => the first reads are warm-up.
    const t1 = T0 + 600_000
    frame(reg, t1, [PARTIAL], [0])
    expect(reg.strikesFor(DEV).map((s) => s.entryId)).toEqual(['2bd4fb28'])
    // The spot is empty: the detector answered and found nothing.
    for (let t = t1 + 1_000; t <= t1 + 12_000; t += 1_000) frame(reg, t, [])
    expect(reg.count(DEV)).toBe(0)
  })

  it('b: the car is simply not detected while other cars are seen: no departure', () => {
    const t1 = T0 + 600_000
    for (let t = t1; t <= t1 + 60_000; t += 1_000) frame(reg, t, [OTHER])
    expect(reg.strikesFor(DEV)).toEqual([])
    expect(reg.count(DEV)).toBe(1)
  })

  it('c: a stationary jittering partial box never arms', () => {
    const t1 = T0 + 600_000
    // Not flagged moving: the tracker has seen this box sit still.
    for (let i = 0; i < 20; i++) {
      frame(reg, t1 + i * 1_000, [{ ...PARTIAL, x: PARTIAL.x + (i % 2) * 6 }], [])
    }
    expect(reg.strikesFor(DEV)).toEqual([])
    expect(reg.count(DEV)).toBe(1)
  })

  it('c2: the movement witness refuses a jittering still track and accepts a travelling one', () => {
    const still = { klass: 'vehicle', firstBox: PARTIAL, lastBox: { ...PARTIAL, x: PARTIAL.x + 6 } }
    const going = { klass: 'vehicle', firstBox: PARKED, lastBox: PARTIAL }
    const det = [{ bbox: { ...PARTIAL, x: PARTIAL.x + 6 }, class: 'vehicle' }]
    expect([...movingDetectionIndices(det, [still])]).toEqual([])
    expect([...movingDetectionIndices(det, [going])]).toEqual([0])
  })

  it('d: the arming log carries tags deviceId and names the reason', () => {
    frame(reg, T0 + 600_000, [PARTIAL], [0])
    const armed = lines.find((l) => l.msg === 'stationary departure strike armed')
    expect(armed?.ctx?.tags).toEqual({ deviceId: DEV })
    expect(armed?.ctx?.meta?.['armedBy']).toBe('witnessed-movement')
  })
})
