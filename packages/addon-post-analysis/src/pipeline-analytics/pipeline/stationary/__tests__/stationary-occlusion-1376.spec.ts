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
 *  3. a retirement by absence waits for a look that is still on its way, but a
 *     look that gets NO ANSWER (refused, failed, timed out) neither confirms nor
 *     blocks: the entry is decided on the evidence fixes 1 and 2 already
 *     require, and the decision is logged with what decided it.
 *
 * The 21 Dec departure (same camera): witnessed movement, five clean absent
 * reads, every look refused (`not-watching` / `not-attached`) — and the entry
 * stayed as a ghost for 12 minutes because the strike expired unconfirmed.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { IScopedLogger, LogTags } from '@dominevo/types'

import { makeAnalyticsRecordsNow, type FakeRecords } from '../../../__tests__/fake-records.js'
import { StationaryObjectRegistry } from '../stationary-registry.js'
import type { ConfirmationLookReport, StationaryEntry } from '../stationary-types.js'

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
  let settle: (outcome: ConfirmationLookReport) => void
  let asks = 0
  let changes: string[] = []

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
    changes = []
    settle = () => {
      throw new Error('no confirmation look was asked')
    }
    reg = new StationaryObjectRegistry({
      records: world.records,
      logger: capturingLogger(lines),
      entryTtlMs: 300_000,
      onChange: (c) => {
        changes.push(c.phase)
      },
      requestConfirmationLook: (ask) => {
        asks += 1
        settle = ask.onSettled
      },
    })
    await reg.promote(entry)
    // Session running: strong reads of the parked car and of the other one.
    for (let t = 0; t <= 1_000; t += 1_000) frame(T0 + t, [car(PARKED), car(OTHER)])
  })

  it('replays the 18 Dec burst: people in front the whole time, another car elsewhere, a refused look: the entry STAYS', () => {
    const crowd = [person(PERSON), person({ ...PERSON, x: 700 })]
    arm([car(PARTIAL), car(OTHER), ...crowd])
    settle('refused')
    run([car(OTHER), ...crowd], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    expect(changes).toEqual(['appeared'])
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

  it('3: a refused look does not hold a departure the evidence already proves — the 21 Dec scene: one departed, then the return appears', async () => {
    arm([car(PARTIAL)])
    settle('refused')
    run([], STEP, 8_000)
    expect(reg.count(DEV)).toBe(0)
    expect(changes).toEqual(['appeared', 'departed'])
    const decided = lines.find((l) =>
      l.msg.startsWith('stationary retirement decided on the evidence'),
    )
    expect(decided?.ctx?.tags).toEqual({ deviceId: DEV })
    expect(decided?.ctx?.meta?.['lookOutcome']).toBe('refused')
    expect(decided?.ctx?.meta?.['decidedBy']).toBe('evidence')
    // The car comes back twelve minutes later: the spot is free to be taken.
    await reg.promote({ ...entry, id: 'b1', firstSeenAt: ARM_AT + 700_000 })
    expect(changes).toEqual(['appeared', 'departed', 'appeared'])
    expect(reg.count(DEV)).toBe(1)
  })

  it('3a: the look is still pending when the evidence is complete and the session ends — when it comes back refused the entry is retired, no frame needed', () => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    settle('refused')
    expect(reg.count(DEV)).toBe(0)
    expect(changes).toEqual(['appeared', 'departed'])
  })

  it('3e: a look that never comes back does not let a fully evidenced strike expire: the next frame past the strike TTL retires it', () => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    // The session is over; the next observation is minutes later.
    frame(ARM_AT + 180_000, [])
    expect(reg.count(DEV)).toBe(0)
    expect(changes).toEqual(['appeared', 'departed'])
    expect(lines.find((l) => l.msg === 'stationary entry retired')?.ctx?.meta?.['cause']).toBe(
      'sustained-absence',
    )
  })

  it('3f: a strike WITHOUT the evidence expires and says which condition was missing', () => {
    arm([car(PARTIAL)])
    settle('refused')
    run([], STEP, 400)
    frame(ARM_AT + 180_000, [])
    expect(reg.count(DEV)).toBe(1)
    const expired = lines.find((l) => l.msg === 'stationary departure strike expired unconfirmed')
    expect(expired?.ctx?.tags).toEqual({ deviceId: DEV })
    expect(expired?.ctx?.meta?.['missing']).toBe('clean-absent-reads')
  })

  it('3g: the look answers PRESENT (the car is read again): the strike is cancelled and the entry stays', () => {
    arm([car(PARTIAL)])
    settle('answered')
    run([car(PARKED)], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    expect(reg.strikesFor(DEV)).toEqual([])
    expect(changes).toEqual(['appeared'])
  })

  it('3h: a refused look is asked again while the strike is alive and the evidence is not complete', () => {
    arm([car(PARTIAL), person(PERSON)])
    settle('refused')
    expect(asks).toBe(1)
    run([person(PERSON)], STEP, 4_000)
    expect(asks).toBe(2)
    expect(reg.count(DEV)).toBe(1)
  })

  it('3c: a refused look in an occluded scene keeps the entry however long it lasts (evidence never completes)', () => {
    arm([car(PARTIAL), person(PERSON)])
    settle('refused')
    run([person(PERSON)], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    frame(ARM_AT + 180_000, [person(PERSON)])
    expect(reg.count(DEV)).toBe(1)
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

  it('3b: a look that has not come back yet holds the retirement, for a bounded time', () => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    // Past the window the look is a timeout, which is no answer.
    run([], 8_000 + STEP, 25_000)
    expect(reg.count(DEV)).toBe(0)
    expect(
      lines.find((l) => l.msg.startsWith('stationary retirement decided on the evidence'))?.ctx
        ?.meta?.['lookOutcome'],
    ).toBe('timed-out')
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
