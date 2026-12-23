/**
 * planning#1376 — a parked car (oversize entry, areaFrac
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
 * A later departure in the same scene: witnessed movement, five clean absent
 * reads, every look refused (`not-watching` / `not-attached`) — and the entry
 * stayed as a ghost for 12 minutes because the strike expired unconfirmed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger, LogTags } from '@dominevo/types'

import { makeAnalyticsRecordsNow, type FakeRecords } from '../../../__tests__/fake-records.js'
import { StationaryObjectRegistry } from '../stationary-registry.js'
import {
  CONFIRMATION_LOOK_WINDOW_MS,
  type ConfirmationLookReport,
  EVIDENCE_ONLY_MIN_ABSENCE_SPAN_MS,
  type StationaryEntry,
} from '../stationary-types.js'

const DEV = 7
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
  let allSettles: ((outcome: ConfirmationLookReport) => void)[] = []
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
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    asks = 0
    allSettles = []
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
        allSettles.push(ask.onSettled)
      },
    })
    await reg.promote(entry)
    // Session running: strong reads of the parked car and of the other one.
    for (let t = 0; t <= 1_000; t += 1_000) frame(T0 + t, [car(PARKED), car(OTHER)])
  })

  afterEach(() => {
    reg.stop()
    vi.useRealTimers()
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
    expect(Number(decided?.ctx?.meta?.['cleanSpanMs'])).toBeGreaterThanOrEqual(
      EVIDENCE_ONLY_MIN_ABSENCE_SPAN_MS,
    )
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

  it('3e: look pending, evidence complete, session over: a TIMER at the window decides, not a later frame', () => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    expect(reg.count(DEV)).toBe(1)
    vi.advanceTimersByTime(CONFIRMATION_LOOK_WINDOW_MS - 1)
    expect(reg.count(DEV)).toBe(1)
    vi.advanceTimersByTime(2)
    expect(reg.count(DEV)).toBe(0)
    expect(changes).toEqual(['appeared', 'departed'])
    const decided = lines.find((l) =>
      l.msg.startsWith('stationary retirement decided on the evidence'),
    )
    expect(decided?.ctx?.meta?.['lookOutcome']).toBe('timed-out')
  })

  it('3i: a frame past the strike TTL never retires on held evidence — it reads the car again, and the entry stays', () => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    frame(ARM_AT + 180_000, [car(PARKED)])
    expect(reg.count(DEV)).toBe(1)
    vi.advanceTimersByTime(60_000)
    expect(reg.count(DEV)).toBe(1)
    expect(changes).toEqual(['appeared'])
  })

  it('3i2: an expiry on an empty frame does not retire either — the old session evidence is released', () => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    frame(ARM_AT + 180_000, [])
    expect(reg.count(DEV)).toBe(1)
    vi.advanceTimersByTime(60_000)
    expect(reg.count(DEV)).toBe(1)
    expect(changes).toEqual(['appeared'])
  })

  it('3j: a re-confirmation cancels the held retirement and its timer', () => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    frame(ARM_AT + 8_400, [car(PARKED)])
    vi.advanceTimersByTime(60_000)
    expect(reg.count(DEV)).toBe(1)
    expect(changes).toEqual(['appeared'])
  })

  it.each([
    ['forgetDevice', (r: StationaryObjectRegistry) => r.forgetDevice(DEV)],
    ['clearDevice', (r: StationaryObjectRegistry) => void r.clearDevice(DEV)],
    ['stop', (r: StationaryObjectRegistry) => r.stop()],
  ])('5: %s leaves no look state or timer behind', (_name, act) => {
    arm([car(PARTIAL)])
    run([], STEP, 8_000)
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    act(reg)
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(60_000)
    expect(changes).toEqual(['appeared'])
  })

  it('2: a one-second detector dropout with a refused look does not retire a present car', () => {
    arm([car(PARTIAL)])
    settle('refused')
    // Nothing observed for 2.2 s, then five empty reads inside 0.8 s: the strike is old
    // enough and has five reads, but the run of empty reads is far too short to be proof.
    for (let t = 2_200; t <= 3_000; t += STEP) frame(ARM_AT + t, [])
    expect(reg.count(DEV)).toBe(1)
    frame(ARM_AT + 3_200, [car(PARKED)])
    expect(reg.count(DEV)).toBe(1)
    expect(changes).toEqual(['appeared'])
  })

  it("2b: the empty reads must span the minimum time, and a confirmed look keeps today's rule", () => {
    arm([car(PARTIAL)])
    settle('refused')
    for (let t = 2_200; t < 2_200 + EVIDENCE_ONLY_MIN_ABSENCE_SPAN_MS - STEP; t += STEP) {
      frame(ARM_AT + t, [])
    }
    expect(reg.count(DEV)).toBe(1)
    // The look was asked again while the evidence was short; it is refused too.
    settle('refused')
    frame(ARM_AT + 2_200 + EVIDENCE_ONLY_MIN_ABSENCE_SPAN_MS, [])
    expect(reg.count(DEV)).toBe(0)
  })

  it('2c: the same dropout with a look that ANSWERED retires as before', () => {
    arm([car(PARTIAL)])
    settle('answered')
    for (let t = 2_200; t <= 3_000; t += STEP) frame(ARM_AT + t, [])
    expect(reg.count(DEV)).toBe(0)
  })

  it('4: a look that settles late cannot overwrite the outcome of a newer strike', () => {
    arm([car(PARTIAL)])
    expect(asks).toBe(1)
    frame(ARM_AT + 500, [car(PARKED)])
    expect(reg.strikesFor(DEV)).toEqual([])
    frame(ARM_AT + 2_000, [car(PARTIAL)], [0])
    expect(asks).toBe(2)
    // The first strike's look finally comes back refused.
    allSettles[0]?.('refused')
    run([], 2_000 + STEP, 8_000)
    // The second look is still pending: the retirement waits for it.
    expect(reg.count(DEV)).toBe(1)
    allSettles[1]?.('answered')
    run([], 8_000 + STEP, 8_400)
    expect(reg.count(DEV)).toBe(0)
  })

  it('5a: a person walks to the car, the car drives off, the spot reads empty for 3 s, the look is refused: it retires', () => {
    arm([car(PARTIAL), person(PERSON)])
    settle('refused')
    // The driver stands in front of the car for three reads, then both are gone.
    for (let t = STEP; t <= 3 * STEP; t += STEP) frame(ARM_AT + t, [person(PERSON)])
    expect(reg.count(DEV)).toBe(1)
    run([], 4 * STEP, 8_000)
    expect(reg.count(DEV)).toBe(0)
    expect(changes).toEqual(['appeared', 'departed'])
    const decided = lines.find((l) =>
      l.msg.startsWith('stationary retirement decided on the evidence'),
    )
    expect(Number(decided?.ctx?.meta?.['cleanSpanMs'])).toBeGreaterThanOrEqual(
      EVIDENCE_ONLY_MIN_ABSENCE_SPAN_MS,
    )
    expect(Number(decided?.ctx?.meta?.['cleanReads'])).toBeGreaterThanOrEqual(5)
  })

  it('5b: occluded reads interleaved so that no clean run reaches the minimum span: it stays', () => {
    arm([car(PARTIAL), person(PERSON)])
    settle('refused')
    // One person read, then 1.0 s of clean empty reads, again and again.
    for (let base = STEP; base < 12_000; base += 1_200) {
      frame(ARM_AT + base, [person(PERSON)])
      for (let t = base + STEP; t < base + 1_200; t += STEP) frame(ARM_AT + t, [])
      settle('refused')
    }
    expect(reg.count(DEV)).toBe(1)
    expect(changes).toEqual(['appeared'])
  })

  it('5c: a read that holds the entry again restarts the clean run too', () => {
    arm([car(PARTIAL)])
    settle('refused')
    // 1.4 s of empty reads, the car is read again for one frame, 1.4 s more.
    for (let t = STEP; t <= 1_400; t += STEP) frame(ARM_AT + t, [])
    frame(ARM_AT + 1_600, [car(PARKED)])
    expect(reg.strikesFor(DEV)).toEqual([])
    expect(reg.count(DEV)).toBe(1)
  })

  it('5d: a refusal that lands before the clean span is complete does not end the matter — a later look decides on the longer evidence', () => {
    arm([car(PARTIAL), person(PERSON)])
    // The look is still pending while the driver stands in front for 2 s.
    run([person(PERSON)], STEP, 2_000)
    run([], 2_000 + STEP, 3_000)
    expect(reg.count(DEV)).toBe(1)
    settle('refused')
    expect(reg.count(DEV)).toBe(1)
    // The strike lives on and the look is asked again; frames keep coming.
    run([], 3_000 + STEP, 5_000)
    expect(asks).toBe(2)
    expect(reg.count(DEV)).toBe(1)
    settle('refused')
    expect(reg.count(DEV)).toBe(0)
    expect(changes).toEqual(['appeared', 'departed'])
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

describe('a departing-read strike is held to the same occluder check before an evidence-only retirement (planning#1376)', () => {
  const SMALL = { x: 100, y: 100, w: 80, h: 60 }
  /** Slid right: IoU ~0.23 with SMALL, centre outside it — a bare departing read. */
  const SLID = { x: 150, y: 100, w: 80, h: 60 }
  const small: StationaryEntry = { ...entry, id: 'b0cc0001', bbox: SMALL }
  const BODY = { x: 110, y: 110, w: 40, h: 40 }
  let reg: StationaryObjectRegistry
  let lines: LogLine[]
  let settle: (outcome: ConfirmationLookReport) => void = () => undefined

  function frame(at: number, reads: readonly Read[]): void {
    reg.noteFrame(DEV, at)
    const res = reg.filter({
      deviceId: DEV,
      detections: reads,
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

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    lines = []
    reg = new StationaryObjectRegistry({
      records: makeAnalyticsRecordsNow().records,
      logger: capturingLogger(lines),
      entryTtlMs: 300_000,
      requestConfirmationLook: (ask) => {
        settle = ask.onSettled
      },
    })
    await reg.promote(small)
    for (let t = 0; t <= 1_000; t += 1_000) frame(T0 + t, [car(SMALL)])
    // The departing read arms the strike (warm-up is long past).
    frame(ARM_AT, [car(SLID)])
    expect(reg.strikesFor(DEV).map((s) => s.entryId)).toEqual(['b0cc0001'])
  })

  afterEach(() => {
    reg.stop()
    vi.useRealTimers()
  })

  it('a person over the entry: a refused look cannot retire it, and the log says what was measured', () => {
    settle('refused')
    for (let t = STEP; t <= 8_000; t += STEP) frame(ARM_AT + t, [person(BODY)])
    expect(reg.count(DEV)).toBe(1)
    const held = lines.find((l) => l.msg.startsWith('stationary retirement held'))
    expect(held?.ctx?.tags).toEqual({ deviceId: DEV })
    expect(held?.ctx?.meta?.['missing']).toBe('clean-reads')
  })

  it("the same person with a look that ANSWERED: today's rule, it retires", () => {
    settle('answered')
    for (let t = STEP; t <= 8_000; t += STEP) frame(ARM_AT + t, [person(BODY)])
    expect(reg.count(DEV)).toBe(0)
  })

  it('nobody over the entry: a refused look retires it, and the log says how long the clean run was', () => {
    settle('refused')
    for (let t = STEP; t <= 8_000; t += STEP) frame(ARM_AT + t, [])
    expect(reg.count(DEV)).toBe(0)
    const decided = lines.find((l) =>
      l.msg.startsWith('stationary retirement decided on the evidence'),
    )
    expect(Number(decided?.ctx?.meta?.['cleanReads'])).toBeGreaterThanOrEqual(5)
  })
})
