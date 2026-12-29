/** Which positions of a finger go on to the reader (planning#1368). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POSITION_EVERY_MS } from '../limits.js'
import { PositionPace } from '../position-pace.js'
import { fakeAllTime } from './fixtures/recorded-rig.js'

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

describe('the pace of a finger', () => {
  it('hands on the first at once, then the newest, one in 33 ms', async () => {
    const handed: { readonly at: number; readonly position: number }[] = []
    const pace = new PositionPace<number>((position) =>
      handed.push({ at: performance.now(), position }),
    )
    for (let index = 0; index < 100; index += 1) {
      pace.take(index)
      await vi.advanceTimersByTimeAsync(10)
    }
    await vi.advanceTimersByTimeAsync(100)
    expect(handed[0]?.position).toBe(0)
    expect(handed.at(-1)?.position).toBe(99)
    const gaps = handed.slice(1).map(({ at }, index) => at - (handed[index]?.at ?? 0))
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(POSITION_EVERY_MS)
    expect(handed.length).toBeLessThanOrEqual(1 + Math.ceil(1_100 / POSITION_EVERY_MS))
  })

  it('counts from the picture that was shown, and forgets what waits', async () => {
    const handed: number[] = []
    const pace = new PositionPace<number>((position) => handed.push(position))
    pace.take(1)
    await vi.advanceTimersByTimeAsync(20)
    pace.shown()
    pace.take(2)
    await vi.advanceTimersByTimeAsync(POSITION_EVERY_MS - 1)
    expect(handed).toEqual([1])
    await vi.advanceTimersByTimeAsync(1)
    expect(handed).toEqual([1, 2])
    pace.take(3)
    pace.forget()
    await vi.advanceTimersByTimeAsync(100)
    expect(handed).toEqual([1, 2])
  })
})
