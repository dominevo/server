import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Climb, type Warmed } from '../climb.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const HOUR_MS = 3_600_000

function climbing(warmed: () => Warmed) {
  const steps = {
    warm: vi.fn(async () => warmed()),
    go: vi.fn(),
    missed: vi.fn(),
  }
  return { steps, climb: new Climb(steps) }
}

describe('the way to a better quality', () => {
  it('is tried again when it cannot be read, later each time, and six times in all', async () => {
    const { steps, climb } = climbing(() => 'not-now')
    climb.after('high')
    await vi.advanceTimersByTimeAsync(HOUR_MS)
    expect(steps.missed.mock.calls).toEqual([
      ['high', 1, 10_000],
      ['high', 2, 20_000],
      ['high', 3, 40_000],
      ['high', 4, 60_000],
      ['high', 5, 60_000],
      ['high', 6, null],
    ])
    expect(steps.go).not.toHaveBeenCalled()
    // The player landed somewhere by itself: that does not begin it anew.
    climb.stop()
    climb.after('high')
    await vi.advanceTimersByTimeAsync(HOUR_MS)
    expect(steps.warm).toHaveBeenCalledTimes(6)
    // The page did something.
    climb.cancel()
    climb.after('high')
    await vi.advanceTimersByTimeAsync(HOUR_MS)
    expect(steps.warm).toHaveBeenCalledTimes(12)
  })

  it('is taken as soon as it can be read', async () => {
    let warmed: Warmed = 'not-now'
    const { steps, climb } = climbing(() => warmed)
    climb.after('high')
    await vi.advanceTimersByTimeAsync(5_000)
    warmed = 'there'
    await vi.advanceTimersByTimeAsync(10_000)
    expect(steps.go).toHaveBeenCalledExactlyOnceWith('high')
  })

  it('that the device cannot play waits for its answer, and is not tried by itself', async () => {
    let warmed: Warmed = 'unplayable'
    const { steps, climb } = climbing(() => warmed)
    climb.after('high')
    await vi.advanceTimersByTimeAsync(HOUR_MS)
    expect(steps.warm).toHaveBeenCalledTimes(1)
    warmed = 'there'
    climb.retry()
    await vi.advanceTimersByTimeAsync(0)
    expect(steps.go).toHaveBeenCalledExactlyOnceWith('high')
  })

  it('ends when it is called off while it is read', async () => {
    const { steps, climb } = climbing(() => 'not-now')
    steps.warm.mockImplementation(async () => {
      climb.cancel()
      return 'not-now'
    })
    climb.after('high')
    await vi.advanceTimersByTimeAsync(HOUR_MS)
    expect(steps.warm).toHaveBeenCalledTimes(1)
    expect(steps.missed).not.toHaveBeenCalled()
  })
})
