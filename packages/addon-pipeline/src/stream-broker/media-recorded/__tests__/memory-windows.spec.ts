/** What the drags of one viewer may keep in the memory of the hub (planning#1368). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryWindows } from '../index.js'
import { fakeAllTime, HOUR, RecordedRig } from './fixtures/recorded-rig.js'
import { T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000
const MB = 1024 * 1024

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

const fragment = (startMs: number, bytes: number) => ({
  startMs,
  durMs: 2_000,
  aus: [{ data: Buffer.alloc(bytes), ptsMs: 0, keyframe: true, codec: 'H264' as const }],
})

/** What a window holds of a quality after more than it takes was put into it. */
function heldOf({ cache }: ReturnType<MemoryWindows['take']>, profile: string): number {
  const count = 70
  for (let index = 0; index < count; index += 1) {
    cache.put(profile, fragment(index * 2_000, MB))
  }
  return Array.from({ length: count }, (_, index) => cache.get(profile, index * 2_000)).filter(
    (held) => held !== null,
  ).length
}

describe('the windows of a hub', () => {
  const owner = (person: string, connection: string) => ({ person, connection })

  it('give a connection one full and three small ones, then only the newest fragment', () => {
    const windows = new MemoryWindows()
    const held = Array.from({ length: 6 }, () => windows.take(owner('a', 'a-1')))
    expect(held.map((window) => heldOf(window, 'low'))).toEqual([48, 8, 8, 8, 1, 1])
    expect(held.map((window) => heldOf(window, 'high')).slice(1)).toEqual([2, 2, 2, 1, 1])
  })

  it('give a person two full and six small ones, over all the connections', () => {
    const windows = new MemoryWindows()
    const held = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((connection) =>
      Array.from({ length: 16 }, () => windows.take(owner('a', String(connection)))),
    )
    const sizes = held.map((window) => heldOf(window, 'low'))
    expect(sizes.filter((size) => size === 48)).toHaveLength(2)
    expect(sizes.filter((size) => size === 8)).toHaveLength(6)
    expect(sizes.filter((size) => size === 1)).toHaveLength(120)
    // Somebody else still gets one of the four.
    expect(windows.take(owner('b', 'b-1')).isFull).toBe(true)
  })

  it('are free again once they are given back, and only once', () => {
    const windows = new MemoryWindows()
    const [first, second] = [windows.take(owner('a', 'a-1')), windows.take(owner('a', 'a-1'))]
    first.release()
    first.release()
    expect(windows.taken).toBe(0)
    expect(windows.take(owner('a', 'a-1')).isFull).toBe(true)
    expect(second.isFull).toBe(false)
  })
})

describe('a stream beyond them', () => {
  it('plays, drags and steps all the same', async () => {
    const rig = new RecordedRig(HOUR)
    for (let stream = 1; stream <= 4; stream += 1) rig.openAt(AT, {}, stream)
    await rig.run(100)
    rig.ask({ t: 'close', stream: 4 })
    const others = new RecordedRig(HOUR, { windows: rig.windows, person: 'busy' })
    for (let stream = 1; stream <= 4; stream += 1) others.openAt(AT, {}, stream)
    await others.run(100)
    const last = new RecordedRig(HOUR, { windows: rig.windows, person: 'busy' })
    for (let stream = 1; stream <= 4; stream += 1) last.openAt(AT, {}, stream)
    const beyond = new RecordedRig(HOUR, { windows: rig.windows, person: 'busy' })
    await last.run(100)
    beyond.openAt(AT)
    await beyond.run(9_000)
    expect(beyond.shown().at(-1)).toBeGreaterThan(AT + 8_000)
    beyond.ask({ t: 'scrubStart', stream: 1 })
    for (const minute of [3, 1, 2]) {
      beyond.ask({ t: 'scrubTo', stream: 1, atMs: AT + minute * MINUTE })
      await beyond.run(200)
      expect(beyond.shown().at(-1)).toBe(AT + minute * MINUTE)
    }
    beyond.ask({ t: 'scrubCommit', stream: 1, atMs: AT + 5 * MINUTE })
    await beyond.run(1_000)
    beyond.ask({ t: 'step', stream: 1, dir: -1 })
    await beyond.run(300)
    expect(beyond.shown().at(-1)).toBeGreaterThan(AT + 5 * MINUTE)
    expect(beyond.said('refused')).toEqual([])
  })
})
