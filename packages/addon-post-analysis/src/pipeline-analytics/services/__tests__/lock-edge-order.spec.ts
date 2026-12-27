/** The order in which the edges of one lock are handed over, and what a hung one costs (planning#1683). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCK_EDGE_TURN_MS, LockEdgeOrder, type LockEdgePlace } from '../lock-edge-order.js'

const LOCK = 7

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** How long this edge waited for its turn; `null` while it still waits. */
function waited(place: LockEdgePlace): () => number | null {
  const from = Date.now()
  let after: number | null = null
  void place.turn().then(() => {
    after = Date.now() - from
  })
  return () => after
}

describe('LockEdgeOrder', () => {
  it('a locking waits for the opening before it, and goes as soon as that is handed over', async () => {
    const order = new LockEdgeOrder()
    const opening = order.enter(LOCK, true)
    const locking = waited(order.enter(LOCK, false))
    await vi.advanceTimersByTimeAsync(300)
    expect(locking()).toBeNull()
    opening.leave()
    await vi.advanceTimersByTimeAsync(0)
    expect(locking()).toBe(300)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a hung opening holds back the lockings after it once, not each of them for the whole bound', async () => {
    const order = new LockEdgeOrder()
    order.enter(LOCK, true)
    await vi.advanceTimersByTimeAsync(4_000)
    const first = waited(order.enter(LOCK, false))
    await vi.advanceTimersByTimeAsync(3_000)
    const second = waited(order.enter(LOCK, false))
    await vi.advanceTimersByTimeAsync(LOCK_EDGE_TURN_MS - 7_000)
    expect([first(), second()]).toEqual([LOCK_EDGE_TURN_MS - 4_000, LOCK_EDGE_TURN_MS - 7_000])
    const later = waited(order.enter(LOCK, false))
    await vi.advanceTimersByTimeAsync(0)
    expect(later()).toBe(0)
  })
})
