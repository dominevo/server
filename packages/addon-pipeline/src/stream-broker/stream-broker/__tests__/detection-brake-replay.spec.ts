/**
 * What was measured on two nodes, played back second by second against the brake that runs by its own
 * clock: whatever its period is, it must act inside the slow stretch, and not on a load that detection
 * bears (D1293, D1309).
 */
import type { CameraLoad } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { linesOf } from '../../media-session/__tests__/fixtures/session-rig.js'
import { DetectionBrake } from '../detection-brake.js'

const ON = 'live conversions start reduced: detection is slower than normal'
const OFF = 'live conversions start in full again'
const TICK_MS = 100
/** The inferences of a camera are not all alike; the mean of these is 1. */
const UNEVEN = [0.8, 1.3, 0.9, 1.1, 0.7, 1.2, 1, 1.05, 0.95, 1]

interface Work {
  readonly cameras?: readonly number[]
  readonly fps?: number
  readonly ms: number
  /** One frame in this many gets no detection. */
  readonly loseOneIn?: number
}

describe('the brake, second by second', () => {
  let counters: Map<number, CameraLoad>
  let answers: 'yes' | 'stale' | 'no' | 'never'
  let running: number
  let frame: number
  let reads: number
  let logger: ReturnType<typeof specLogger>
  let brake: DetectionBrake

  beforeEach(() => {
    vi.useFakeTimers()
    counters = new Map()
    answers = 'yes'
    running = 0
    frame = 0
    reads = 0
    logger = specLogger()
    let told: readonly CameraLoad[] = []
    brake = new DetectionBrake({
      read: () => {
        reads += 1
        if (answers === 'never') return new Promise(() => undefined)
        if (answers === 'no') return Promise.reject(new Error('away'))
        if (answers === 'yes') told = [...counters.values()]
        return Promise.resolve(told)
      },
      running: () => running,
      logger,
      now: () => Date.now(),
    })
    brake.start()
  })

  afterEach(() => {
    brake.stop()
    vi.useRealTimers()
  })

  /** Detection does this for so long. Answers after how many seconds the brake changed, or `null`. */
  const detect = async (seconds: number, work: Work): Promise<number | null> => {
    const { cameras = [1, 2], fps = 5, ms, loseOneIn = 0 } = work
    const before = brake.on
    let changed: number | null = null
    for (const [id, old] of counters) counters.set(id, { ...old, active: cameras.includes(id) })
    const every = 1000 / fps / TICK_MS
    for (let tick = 1; tick <= (seconds * 1000) / TICK_MS; tick += 1) {
      for (const deviceId of cameras) {
        const old = counters.get(deviceId) ?? {
          ...{ deviceId, active: true, answered: 0, answeredMs: 0 },
          ...{ unanswered: 0, shed: 0, superseded: 0 },
        }
        const due = tick % every === 0
        if (due) frame += 1
        const lost = due && loseOneIn > 0 && frame % loseOneIn === 0
        const time = ms * (UNEVEN[frame % UNEVEN.length] ?? 1)
        counters.set(deviceId, {
          ...old,
          answered: old.answered + (due && !lost ? 1 : 0),
          answeredMs: old.answeredMs + (due && !lost ? time : 0),
          superseded: old.superseded + (lost ? 1 : 0),
        })
      }
      await vi.advanceTimersByTimeAsync(TICK_MS)
      if (changed === null && brake.on !== before) changed = (tick * TICK_MS) / 1000
    }
    return changed
  }

  const IDLE: Work = { ms: 35 }
  /** 35 of 688 frames were lost, most of them in one stretch of 25 to 30 seconds: one in eight there. */
  const SLOW: Work = { ms: 66, loseOneIn: 8 }

  it('acts in the first seconds of the slow stretch, not after it', async () => {
    await detect(120, IDLE)
    running = 1
    const after = await detect(27, SLOW)
    expect(after).not.toBeNull()
    expect(after).toBeLessThanOrEqual(8)
    expect(linesOf(logger, ON)).toHaveLength(1)
  })

  it('one camera, 1.45 times slower and losing frames: the two together say it', async () => {
    const one: Work = { cameras: [1], fps: 10, ms: 18 }
    await detect(120, one)
    running = 1
    expect(await detect(20, { ...one, ms: 26 })).toBeNull()
    const after = await detect(27, { ...one, ms: 26, loseOneIn: 6 })
    expect(after).not.toBeNull()
    expect(after).toBeLessThanOrEqual(10)
  })

  it.each([
    ['1 at 1080p', 56, 65],
    ['2 at 1080p', 66, 73],
    ['1 at 4K', 57, 59],
    ['2 at 4K', 60, 67],
    ['1 without a speed limit', 55, 60],
  ])('a node that encodes on its graphics chip, %s: never', async (_what, mean, worst) => {
    const cameras = [1, 2, 3]
    await detect(120, { cameras, ms: 51 })
    running = 2
    expect(await detect(60, { cameras, ms: mean })).toBeNull()
    expect(await detect(30, { cameras, ms: worst })).toBeNull()
    expect(await detect(60, { cameras, ms: mean, loseOneIn: 40 })).toBeNull()
    expect(linesOf(logger, ON)).toHaveLength(0)
  })

  it('the same cameras see more for a while: three times as long, and no frame lost', async () => {
    await detect(120, IDLE)
    running = 1
    for (let i = 0; i < 6; i += 1) {
      expect(await detect(30, { ms: 110 })).toBeNull()
      expect(await detect(30, IDLE)).toBeNull()
    }
  })

  it('one hiccup is not a slow node', async () => {
    await detect(120, IDLE)
    running = 1
    for (let i = 0; i < 5; i += 1) {
      expect(await detect(2, { ms: 300, loseOneIn: 3 })).toBeNull()
      expect(await detect(8, IDLE)).toBeNull()
    }
  })

  it('goes off by itself half a minute after detection recovered, and does not flap', async () => {
    await detect(120, IDLE)
    running = 1
    await detect(12, SLOW)
    // The stretch is not even: good seconds in between end nothing.
    for (let i = 0; i < 6; i += 1) {
      expect(await detect(8, IDLE)).toBeNull()
      expect(await detect(8, SLOW)).toBeNull()
    }
    expect(brake.on).toBe(true)
    const after = await detect(60, { ms: 37 })
    expect(after).toBeGreaterThanOrEqual(28)
    expect(after).toBeLessThanOrEqual(42)
    expect(linesOf(logger, ON)).toHaveLength(1)
    expect(linesOf(logger, OFF)).toHaveLength(1)
  })

  it.each([
    'no',
    'never',
    'stale',
  ] as const)('on, and then the readings are gone (%s): off within a minute', async (gone) => {
    await detect(120, IDLE)
    running = 1
    await detect(12, SLOW)
    expect(brake.on).toBe(true)
    answers = gone
    const after = await detect(60, SLOW)
    expect(after).toBeGreaterThanOrEqual(20)
    expect(after).toBeLessThanOrEqual(45)
  })

  it.each([
    'no',
    'never',
    'stale',
  ] as const)('readings that are missing (%s) are no evidence, and one that is lost costs nothing', async (gone) => {
    await detect(120, IDLE)
    running = 1
    answers = gone
    expect(await detect(60, SLOW)).toBeNull()
    answers = 'yes'
    const after = await detect(27, SLOW)
    expect(after).not.toBeNull()
    expect(after).toBeLessThanOrEqual(12)
  })

  it('cameras that detect only on motion teach what is normal in short bursts, and only without a conversion', async () => {
    for (let i = 0; i < 4; i += 1) {
      await detect(5, { cameras: [1], ms: 18 })
      await detect(40, { cameras: [], ms: 0 })
    }
    // Motion while a conversion runs, and in the minute after it: slow, and learned by nobody.
    running = 1
    await detect(5, { cameras: [1], ms: 26 })
    running = 0
    await detect(30, { cameras: [], ms: 0 })
    await detect(20, { cameras: [1], ms: 26 })
    running = 1
    expect(await detect(10, { cameras: [1], ms: 32, loseOneIn: 5 })).toBeLessThanOrEqual(8)
  })

  it('a normal that only a moment showed is not one: the first inferences after a start are slow', async () => {
    await detect(3, { ms: 400 })
    await detect(90, IDLE)
    running = 1
    expect(await detect(27, SLOW)).toBeLessThanOrEqual(8)
  })

  it('and nothing is compared with a normal that a few seconds showed', async () => {
    await detect(5, IDLE)
    running = 1
    expect(await detect(27, SLOW)).toBeNull()
  })

  it('a camera with few frames is judged on enough of them, only later', async () => {
    await detect(120, { cameras: [1], fps: 1, ms: 35 })
    running = 1
    expect(await detect(60, { cameras: [1], fps: 1, ms: 66, loseOneIn: 4 })).toBeLessThanOrEqual(24)
  })

  it('no camera detects any more: off', async () => {
    await detect(120, IDLE)
    running = 1
    await detect(12, SLOW)
    expect(await detect(60, { cameras: [], ms: 0 })).toBeLessThanOrEqual(42)
  })

  it('a node without detection has no brake', async () => {
    running = 5
    expect(await detect(120, { cameras: [], ms: 0 })).toBeNull()
    expect(reads).toBeGreaterThan(10)
  })
})
