/**
 * planning#923 — camera 617, a parked car at 0.41 of the frame (oversize).
 *
 * (A) it drove away and the zone stayed occupied for 26 wall minutes: an
 *     oversize entry reads a weak overlap as a MISS, so no departing read ever
 *     armed a strike and only the 300 s watched-TTL could retire it.
 * (B) at night the same car, unconfirmed, was retired by the TTL because SOME
 *     vehicle was detected elsewhere in the view; a minute later it was
 *     detected again and a new entry was born on the same spot.
 */
import { beforeEach, describe, expect, it } from 'vitest'

import { makeAnalyticsRecordsNow, type FakeRecords } from '../../../__tests__/fake-records.js'
import { createNoopLogger } from '../../../../embedding-encoder/shared/noop-logger.js'
import { StationaryObjectRegistry } from '../stationary-registry.js'
import type { StationaryEntry } from '../stationary-types.js'

const DEV = 617
const T0 = 1_789_000_000_000
const TTL = 300_000
const W = 1920
const H = 1080
/** 0.41 of the frame. */
const PARKED = { x: 200, y: 100, w: 1100, h: 840 }

const entry: StationaryEntry = {
  id: '093b9dbb',
  deviceId: DEV,
  className: 'vehicle',
  bbox: PARKED,
  frameWidth: W,
  frameHeight: H,
  firstSeenAt: T0 - 3_600_000,
  becameStationaryAt: T0 - 3_600_000,
  lastConfirmedAt: T0,
}

function frame(
  reg: StationaryObjectRegistry,
  at: number,
  boxes: ReadonlyArray<{ x: number; y: number; w: number; h: number }>,
): void {
  // The pipeline marks every processed frame as watched before it gates it.
  reg.noteFrame(DEV, at)
  const res = reg.filter({
    deviceId: DEV,
    detections: boxes.map((bbox) => ({ bbox, className: 'vehicle' })),
    frameWidth: W,
    frameHeight: H,
    timestamp: at,
  })
  reg.applyFrameOutcome({
    deviceId: DEV,
    confirmed: res.confirmed,
    woken: res.woken,
    timestamp: at,
  })
}

describe('an oversize parked vehicle (planning#923)', () => {
  let world: FakeRecords
  let reg: StationaryObjectRegistry

  beforeEach(async () => {
    world = makeAnalyticsRecordsNow()
    reg = new StationaryObjectRegistry({
      records: world.records,
      logger: createNoopLogger(),
      entryTtlMs: TTL,
    })
    await reg.promote(entry)
  })

  it('A: frees through the departure path when the car drives out, long before the TTL', () => {
    // Session already running, so the departing reads are not warm-up.
    for (let t = 0; t < 10_000; t += 1_000) frame(reg, T0 + t, [PARKED])
    // The car slides out: overlaps the old box, centre now outside it.
    const t1 = T0 + 12_000
    for (let i = 0; i < 4; i++) {
      frame(reg, t1 + i * 1_000, [{ x: 900 + i * 300, y: 100, w: 1100, h: 840 }])
    }
    // Empty frames afterwards, well inside the TTL.
    for (let t = t1 + 4_000; t < t1 + 40_000; t += 1_000) frame(reg, t, [])
    expect(reg.count(DEV)).toBe(0)
  })

  it('a passing car arms a strike, a strong read of the parked car cancels it, the entry stays', () => {
    for (let t = 0; t < 8_000; t += 1_000) frame(reg, T0 + t, [PARKED])
    const passing = { x: 900, y: 100, w: 1100, h: 840 }
    frame(reg, T0 + 10_000, [passing])
    expect(reg.strikesFor(DEV).map((s) => s.entryId)).toEqual(['093b9dbb'])
    frame(reg, T0 + 11_000, [PARKED, passing])
    expect(reg.strikesFor(DEV)).toEqual([])
    for (let t = 12_000; t < 40_000; t += 1_000) frame(reg, T0 + t, [PARKED])
    expect(reg.count(DEV)).toBe(1)
  })

  it('B: is not retired as departed because a vehicle was seen elsewhere', async () => {
    // The detector works elsewhere (a small vehicle far from the parked box)
    // and never reads the parked car for longer than the TTL.
    const elsewhere = { x: 1500, y: 800, w: 120, h: 100 }
    for (let t = 1_000; t <= TTL + 60_000; t += 1_000) frame(reg, T0 + t, [elsewhere])
    await reg.sweep(T0 + TTL + 60_000)
    expect(reg.count(DEV)).toBe(1)
  })
})
