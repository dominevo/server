/**
 * What must NOT turn the brake on, however long it lasts, and what must not keep it on for ever: other
 * cameras, chance, and a node that stays slower (D1309). The times are drawn at random from a seed.
 */
import type { CameraLoad } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { linesOf } from '../../media-session/__tests__/fixtures/session-rig.js'
import { DetectionBrake } from '../detection-brake.js'

const ON = 'live conversions start reduced: detection is slower than normal'
const READ_MS = 2_000
const MINUTE = 60
const HOUR = 3_600

interface Work {
  readonly cameras: readonly number[]
  readonly fps: number
  /** The mean time of each camera, in the order of `cameras`. */
  readonly ms: readonly number[]
  readonly spread?: number
  readonly loss?: number
}

/** The same numbers for the same seed. */
function randomOf(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

class Node {
  running = 0
  clock = 1_700_000_000_000
  readonly logger = specLogger()
  readonly brake = new DetectionBrake({
    read: async () => [...this.counters.values()],
    running: () => this.running,
    logger: this.logger,
    now: () => this.clock,
  })
  private readonly counters = new Map<number, CameraLoad>()
  private readonly random: () => number

  constructor(seed = 1) {
    this.random = randomOf(seed)
  }

  get timesOn(): number {
    return linesOf(this.logger, ON).length
  }

  /** Works for so long. Answers after how many seconds the brake changed, or `null`. */
  async work(seconds: number, { cameras, fps, ms, spread = 0, loss = 0 }: Work) {
    const before = this.brake.on
    let changed: number | null = null
    for (let read = 1; read <= (seconds * 1_000) / READ_MS; read += 1) {
      this.clock += READ_MS
      for (const [id, old] of this.counters)
        if (old.active && !cameras.includes(id)) this.counters.set(id, { ...old, active: false })
      cameras.forEach((deviceId, i) => {
        const old = this.counters.get(deviceId)
        let { answered, answeredMs, superseded } = old ?? {
          ...{ answered: 0, answeredMs: 0, superseded: 0 },
        }
        for (let frame = 0; frame < (fps * READ_MS) / 1_000; frame += 1) {
          if (this.random() < loss) superseded += 1
          else {
            answered += 1
            answeredMs += (ms[i] ?? 0) * this.uneven(spread)
          }
        }
        this.counters.set(deviceId, {
          ...{ deviceId, active: true, answered, answeredMs, superseded },
          ...{ unanswered: 0, shed: 0 },
        })
      })
      await this.brake.look()
      if (changed === null && this.brake.on !== before) changed = (read * READ_MS) / 1_000
    }
    return changed
  }

  /** Mean 1, never negative, with a tail to the slow side. */
  private uneven(spread: number): number {
    if (spread === 0) return 1
    const s = Math.sqrt(Math.log(1 + spread * spread))
    const normal =
      Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(2 * Math.PI * this.random())
    return Math.exp(s * normal - (s * s) / 2)
  }
}

describe('other cameras are not a slow node', () => {
  it('as many cameras as before, one of them with a heavier partner', async () => {
    const node = new Node()
    const light: Work = { cameras: [1, 2], fps: 5, ms: [40, 40] }
    const heavy: Work = { cameras: [1, 3], fps: 5, ms: [80, 90], loss: 0.15 }
    await node.work(5 * MINUTE, light)
    node.running = 1
    for (let i = 0; i < 60; i += 1) {
      await node.work(30, light)
      await node.work(30, heavy)
    }
    expect(node.timesOn).toBe(0)
    // The two it knows are still judged.
    expect(await node.work(27, { ...light, ms: [76, 76], loss: 1 / 8 })).toBeLessThanOrEqual(10)
  })

  it('keeps the sets it met last, and not every one there ever was', async () => {
    const node = new Node()
    const alone = (camera: number, ms = 40): Work => ({
      ...{ cameras: [camera], fps: 10, ms: [ms], loss: ms > 40 ? 0.25 : 0 },
    })
    for (let camera = 1; camera <= 80; camera += 1) await node.work(16, alone(camera))
    node.running = 1
    await node.work(4, alone(1, 80))
    expect(await node.work(30, alone(1, 80))).toBeNull()
    expect(await node.work(30, alone(80, 80))).toBeLessThanOrEqual(12)
  })
})

describe('chance is not a slow node', () => {
  const cases = [2, 5, 10].flatMap((fps) =>
    [1.27, 1.3].flatMap((load) =>
      [0.2, 0.35].flatMap((spread) => [0, 0.01].map((loss) => ({ fps, load, spread, loss }))),
    ),
  )
  it.each(
    cases,
  )('$fps frames a second, $load times the normal, spread $spread, loss $loss: never in ten hours', async ({
    fps,
    load,
    spread,
    loss,
  }) => {
    for (const seed of [1, 2]) {
      const node = new Node(seed)
      await node.work(5 * MINUTE, { cameras: [1], fps, ms: [50], spread, loss })
      node.running = 1
      await node.work(5 * HOUR, { cameras: [1], fps, ms: [50 * load], spread, loss })
      expect(node.timesOn).toBe(0)
    }
  }, 30_000)

  it('and the measured slow stretch still turns it on within ten seconds', async () => {
    const late: (number | null)[] = []
    for (let seed = 1; seed <= 100; seed += 1) {
      const node = new Node(seed)
      const quiet: Work = { cameras: [1, 2], fps: 5, ms: [35, 35], spread: 0.35 }
      await node.work(2 * MINUTE, quiet)
      node.running = 1
      const after = await node.work(27, { ...quiet, ms: [66, 66], loss: 1 / 8 })
      if (after === null || after > 10) late.push(after)
    }
    expect(late).toEqual([])
  })
})

describe('a node that stays slower', () => {
  const usual: Work = { cameras: [1], fps: 10, ms: [40] }
  const slower: Work = { cameras: [1], fps: 10, ms: [80], loss: 0.2 }

  it('is let go after five minutes, and the same normal does not hold it again at once', async () => {
    const node = new Node()
    await node.work(2 * MINUTE, usual)
    node.running = 1
    await node.work(10, slower)
    expect(node.brake.on).toBe(true)
    const after = await node.work(6 * MINUTE, slower)
    expect(after).toBeGreaterThanOrEqual(4.5 * MINUTE)
    expect(after).toBeLessThanOrEqual(5 * MINUTE)
    expect(await node.work(13 * MINUTE, slower)).toBeNull()
    expect(node.timesOn).toBe(1)
  })

  it('in eight hours with a conversion open it is held for a quarter of the time at most', async () => {
    const node = new Node()
    await node.work(2 * MINUTE, usual)
    node.running = 1
    let held = 0
    for (let i = 0; i < 8 * 60 * 6; i += 1) {
      await node.work(10, slower)
      if (node.brake.on) held += 10
    }
    expect(held).toBeGreaterThan(0)
    expect(held / (8 * HOUR)).toBeLessThanOrEqual(0.26)
  })

  it('learns its normal anew as soon as it can, not slowly from the old one', async () => {
    const node = new Node()
    await node.work(2 * MINUTE, usual)
    node.running = 1
    await node.work(7 * MINUTE, slower)
    node.running = 0
    await node.work(MINUTE + 14, slower)
    node.running = 1
    await node.work(20 * MINUTE, slower)
    expect(node.timesOn).toBe(1)
    expect(await node.work(27, { ...slower, ms: [152], loss: 0.45 })).toBeLessThanOrEqual(10)
  })
})
