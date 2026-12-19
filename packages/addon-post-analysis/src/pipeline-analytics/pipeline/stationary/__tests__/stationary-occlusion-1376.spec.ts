/**
 * planning#1376 — camera 617, 18-19 Dec: a parked car (oversize entry, areaFrac
 * ~0.335) was retired three times while it never moved, and every retirement
 * flipped the zone free/occupied and sent a notification.
 *
 * The reconstructed 11:41 burst: six person tracks are born in front of the
 * car; a partial vehicle box slides (bestIou ~0.4, centre inside) and arms a
 * departure strike by witnessed movement; the next reads see only ANOTHER parked
 * car elsewhere; the confirmation look was refused (`not-watching`) 0.4 s
 * before the retirement, which went ahead anyway.
 *
 * Holds, each with its own spec that fails without it (another parked car
 * elsewhere is irrelevant in both directions, spec 1):
 *  2. a witnessed strike cannot retire on absence while something occludes;
 *  3. a retirement by absence waits for the confirmation look to ANSWER, and
 *     a look that did not is asked again (never stuck).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { IScopedLogger, LogTags } from '@dominevo/types'

import { makeAnalyticsRecordsNow, type FakeRecords } from '../../../__tests__/fake-records.js'
import { StationaryObjectRegistry } from '../stationary-registry.js'
import type { ConfirmationLookOutcome, StationaryEntry } from '../stationary-types.js'

const DEV = 617
const T0 = 1_789_000_000_000
const W = 1920
const H = 1080
/** areaFrac 0.34: oversize, not scene-sized. */
const PARKED = { x: 200, y: 100, w: 1100, h: 640 }
/** bestIou ~0.4 against PARKED, centre still inside: a partial box sliding. */
const PARTIAL = { x: 560, y: 100, w: 1100, h: 640 }
/** The OTHER parked car, elsewhere in the frame. */
const OTHER = { x: 1500, y: 800, w: 120, h: 100 }
/** A person standing in front of the car. */
const PERSON = { x: 500, y: 300, w: 150, h: 400 }
const ARM_AT = T0 + 3_000
const STEP = 200

const entry: StationaryEntry = {
  id: 'a003c217',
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
interface Read {
  readonly bbox: Box
  readonly className: 'vehicle' | 'person'
}
const car = (bbox: Box): Read => ({ bbox, className: 'vehicle' })
const person = (bbox: Box): Read => ({ bbox, className: 'person' })

describe('an occluded parked car is not a departed one (planning#1376)', () => {
  let world: FakeRecords
  let reg: StationaryObjectRegistry
  let lines: LogLine[]
  let settle: (outcome: ConfirmationLookOutcome) => void
  let asks = 0

  function frame(at: number, reads: readonly Read[], moving: readonly number[] = []): void {
    reg.noteFrame(DEV, at)
    const res = reg.filter({
      deviceId: DEV,
      detections: reads,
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

  /** Arm the strike by witnessed movement: `reads[0]` is the moving partial box. */
  function arm(reads: readonly Read[]): void {
    frame(ARM_AT, reads, [0])
    expect(reg.strikesFor(DEV).map((s) => s.entryId)).toEqual(['a003c217'])
  }

  /** `seconds` of frames at 5 fps after the arming read. */
  function run(reads: readonly Read[], fromMs: number, toMs: number): void {
    for (let t = fromMs; t <= toMs; t += STEP) frame(ARM_AT + t, reads)
  }

  beforeEach(async () => {
    world = makeAnalyticsRecordsNow()
    lines = []
    asks = 0
    settle = () => {
      throw new Error('no confirmation look was asked')
    }
    reg = new StationaryObjectRegistry({
      records: world.records,
      logger: capturingLogger(lines),
      entryTtlMs: 300_000,
      requestConfirmationLook: (ask) => {
        asks += 1
        settle = ask.onSettled
      },
    })
    await reg.promote(entry)
    // Session running: strong reads of the parked car and of the other one.
    for (let t = 0; t <= 1_000; t += 1_000) frame(T0 + t, [car(PARKED), car(OTHER)])
  })

  it('replays the 11:41 burst: people in front, another car elsewhere, a refused look', () => {
    arm([car(PARTIAL), car(OTHER), person(PERSON), person({ ...PERSON, x: 700 })])
    settle('refused')
    // Occluded, then the people leave and only the other car is read.
    run([car(OTHER), person(PERSON), person({ ...PERSON, x: 700 })], STEP, 2_000)
    run([car(OTHER)], 2_000 + STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    expect(lines.some((l) => l.msg === 'stationary entry retired')).toBe(false)
  })

  it('1: another parked car in view is irrelevant — the watched car leaves, the other stays, it retires', () => {
    arm([car(PARTIAL), car(OTHER)])
    settle('answered')
    run([car(OTHER)], STEP, 8_000)
    expect(reg.count(DEV)).toBe(0)
    const retired = lines.find((l) => l.msg === 'stationary entry retired')
    expect(retired?.ctx?.meta?.['cause']).toBe('sustained-absence')
  })

  it('2: a witnessed strike does not retire while a person stands over the entry', () => {
    arm([car(PARTIAL), person(PERSON)])
    settle('answered')
    run([person(PERSON)], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    const deferred = lines.find((l) => l.msg === 'stationary absence read not counted')
    expect(deferred?.ctx?.meta?.['reason']).toBe('occluded')
  })

  it('3: a refused confirmation look keeps the entry and says so, tagged', () => {
    arm([car(PARTIAL)])
    settle('refused')
    run([], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    const held = lines.find(
      (l) => l.msg === 'stationary retirement held — the confirmation look did not answer',
    )
    expect(held?.ctx?.tags).toEqual({ deviceId: DEV })
    expect(held?.ctx?.meta?.['lookOutcome']).toBe('refused')
  })

  it('3c: a refused look is asked again and the retirement goes through once one answers empty', () => {
    arm([car(PARTIAL), car(OTHER)])
    settle('refused')
    // Held: the next reads past the gap ask a new look (pending) and retire nothing.
    run([car(OTHER)], STEP, 4_000)
    expect(reg.count(DEV)).toBe(1)
    expect(asks).toBe(2)
    settle('answered')
    run([car(OTHER)], 4_000 + STEP, 8_000)
    expect(reg.count(DEV)).toBe(0)
  })

  it('3d: nobody listening for a look (none registered): the retirement goes through as before', async () => {
    const bare = new StationaryObjectRegistry({
      records: makeAnalyticsRecordsNow().records,
      logger: capturingLogger([]),
      entryTtlMs: 300_000,
    })
    await bare.promote(entry)
    const step = (at: number, reads: readonly Read[], moving: readonly number[] = []): void => {
      bare.noteFrame(DEV, at)
      const res = bare.filter({
        deviceId: DEV,
        detections: reads,
        frameWidth: W,
        frameHeight: H,
        timestamp: at,
        movingIndices: new Set(moving),
      })
      bare.applyFrameOutcome({
        deviceId: DEV,
        confirmed: res.confirmed,
        woken: res.woken,
        timestamp: at,
      })
    }
    for (let t = 0; t <= 1_000; t += 1_000) step(T0 + t, [car(PARKED), car(OTHER)])
    step(ARM_AT, [car(PARTIAL), car(OTHER)], [0])
    for (let t = STEP; t <= 8_000; t += STEP) step(ARM_AT + t, [car(OTHER)])
    expect(bare.count(DEV)).toBe(0)
  })

  it('3b: a look that has not come back yet holds the retirement too', () => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
  })

  it('a REAL departure still retires: car box gone, nothing over the spot, look answered empty', () => {
    arm([car(PARTIAL)])
    settle('answered')
    run([], STEP, 8_000)
    expect(reg.count(DEV)).toBe(0)
    const retired = lines.find((l) => l.msg === 'stationary entry retired')
    expect(retired?.ctx?.meta?.['cause']).toBe('sustained-absence')
  })

  it('and once the people walk away, the empty spot retires it (occlusion ends, absence is real)', () => {
    arm([car(PARTIAL), person(PERSON)])
    settle('answered')
    run([person(PERSON)], STEP, 2_000)
    expect(reg.count(DEV)).toBe(1)
    run([], 2_000 + STEP, 8_000)
    expect(reg.count(DEV)).toBe(0)
  })
})
