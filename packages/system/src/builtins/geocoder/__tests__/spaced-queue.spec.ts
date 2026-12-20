/**
 * The geocoder's one upstream lane (planning#1383): tasks run one at a time and no two STARTS are
 * closer than the spacing, on a clock the spec moves.
 *
 * Disarm: drop the `sleep` in `run` and the spacing row reads 0 ms apart; make `tail` the raw
 * result and the rejected-task row breaks the next task.
 */
import { describe, expect, it } from 'vitest'
import { QueueFullError, SpacedQueue } from '../spaced-queue.js'

function rig(spacing = 1_100, maxPending = 20) {
  const clock = { now: 5_000 }
  const queue = new SpacedQueue({
    minSpacingMs: spacing,
    maxPending,
    now: () => clock.now,
    sleep: (ms) => {
      clock.now += ms
      return Promise.resolve()
    },
  })
  return { clock, queue }
}

describe('SpacedQueue', () => {
  it('starts each task at least the spacing after the previous one', async () => {
    const { clock, queue } = rig()
    const starts: number[] = []
    await Promise.all(
      [1, 2, 3].map((n) =>
        queue.run(() => {
          starts.push(clock.now)
          return Promise.resolve(n)
        }),
      ),
    )
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(1_100)
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(1_100)
  })

  it('a rejected task does not break the lane for the next one', async () => {
    const { queue } = rig()
    const first = queue.run(() => Promise.reject(new Error('upstream down')))
    const second = queue.run(() => Promise.resolve('ok'))
    await expect(first).rejects.toThrow('upstream down')
    await expect(second).resolves.toBe('ok')
  })

  it('holdFor pushes the next start back', async () => {
    const { clock, queue } = rig(0)
    queue.holdFor(60_000)
    const started = clock.now
    await queue.run(() => Promise.resolve(null))
    expect(clock.now - started).toBeGreaterThanOrEqual(60_000)
  })

  it('refuses a task past the bound with the typed busy reason, and accepts again once drained', async () => {
    const { queue } = rig(1_100, 2)
    const ran: number[] = []
    const accepted = [1, 2].map((n) => queue.run(() => Promise.resolve(ran.push(n))))
    await expect(queue.run(() => Promise.resolve(3))).rejects.toBeInstanceOf(QueueFullError)
    await Promise.all(accepted)
    await queue.run(() => Promise.resolve(ran.push(4)))
    expect(ran).toEqual([1, 2, 4])
  })
})
