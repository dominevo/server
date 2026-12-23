/**
 * planning#1505 — a grouped close (or an instant row) whose outbox write is refused. The window
 * is already out of its buffer, so the refused rows go to the outbox's ONE refused-row queue and
 * are written again under the same id (about a minute, growing gaps); a store that stays down is
 * an ERROR on the record naming device and target, never the "every row already existed" line.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  boot,
  DEVICE,
  event,
  type Harness,
  makeHarness,
  outboxIds,
  rule,
  T0,
} from './grouped-harness.js'
import { makeNcRecords, withNcFaults } from './support/nc-test-deps.js'

function faultyHarness(failures: { left: number }): Harness {
  return makeHarness({
    world: withNcFaults(makeNcRecords(), {
      write: (kind) => {
        if (kind !== 'outbox' || failures.left <= 0) return null
        failures.left -= 1
        return 'disk full'
      },
    }),
  })
}

async function closeOneWindow(h: Harness): Promise<void> {
  await boot(h)
  h.outlooks.set('trk-1', { final: true })
  h.center.onObjectEventPersisted(event({ trackId: 'trk-1' }))
  await h.settle()
  await h.tick(T0 + 5_000)
}

describe('grouped close with a refused outbox write (planning#1505)', () => {
  let h: Harness
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })
  afterEach(async () => {
    await h.center.stop()
    vi.useRealTimers()
  })

  it('a hiccup of the store: the refused row is written by the queue a second later, once', async () => {
    h = faultyHarness({ left: 1 })
    await closeOneWindow(h)
    expect(outboxIds(h.world)).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(outboxIds(h.world)).toHaveLength(1)
    // The refusal is on the record (the window had already left its buffer), then the queue wrote it.
    expect(h.linesOf('grouped window closed — the notification queue refused rows')).toHaveLength(1)
    expect(
      h.linesOf('grouped window closed — every row already existed, nothing new enqueued'),
    ).toHaveLength(0)
    expect(
      h.linesOf('grouped notification row refused by the notification queue — not enqueued'),
    ).toHaveLength(0)
  })

  it('a store that stays down: an error naming the device, no row, never "already existed"', async () => {
    h = faultyHarness({ left: 100 })
    await closeOneWindow(h)
    await vi.advanceTimersByTimeAsync(70_000)
    expect(outboxIds(h.world)).toHaveLength(0)
    const refused = h.linesOf('grouped window closed — the notification queue refused rows')
    expect(refused).toHaveLength(1)
    expect(refused[0]?.tags['deviceId']).toBe(DEVICE)
    const gaveUp = h.linesOf(
      'grouped notification row refused by the notification queue — not enqueued',
    )
    expect(gaveUp).toHaveLength(1)
    expect(gaveUp[0]?.tags['deviceId']).toBe(DEVICE)
    expect(gaveUp[0]?.meta['targetId']).toBe('tgt-1')
    expect(
      h.linesOf('grouped window closed — every row already existed, nothing new enqueued'),
    ).toHaveLength(0)
  })

  it('an instant rule whose first write is refused: the row is retried OFF the evaluation chain', async () => {
    const failures = { left: 1 }
    h = faultyHarness(failures)
    await boot(h, rule({ groupingSec: undefined }))
    h.outlooks.set('trk-1', { final: true })
    h.center.onObjectEventPersisted(event({ trackId: 'trk-1' }))
    await h.settle()
    // The evaluation is over and nothing is stored yet: the retry is not holding the chain.
    expect(outboxIds(h.world)).toHaveLength(0)
    const retried = h.linesOf('notification row refused by the notification queue — retried later')
    expect(retried).toHaveLength(1)
    expect(retried[0]?.tags['deviceId']).toBe(DEVICE)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(outboxIds(h.world)).toHaveLength(1)
    expect(
      h.linesOf('notification row refused by the notification queue — not enqueued'),
    ).toHaveLength(0)
  })

  it('an instant rule whose store stays down: an error on the device after the retries', async () => {
    h = faultyHarness({ left: 100 })
    await boot(h, rule({ groupingSec: undefined }))
    h.outlooks.set('trk-1', { final: true })
    h.center.onObjectEventPersisted(event({ trackId: 'trk-1' }))
    await h.settle()
    await vi.advanceTimersByTimeAsync(70_000)
    const error = h.linesOf('notification row refused by the notification queue — not enqueued')
    expect(error[0]?.tags['deviceId']).toBe(DEVICE)
    expect(outboxIds(h.world)).toHaveLength(0)
  })

  it('an export push to a picked target that the store refuses: an error naming the target', async () => {
    h = faultyHarness({ left: 100 })
    await boot(h, rule({ groupingSec: undefined }))
    h.center.onSystemEvent({
      id: 'export-1',
      timestamp: new Date(T0),
      source: { type: 'addon', id: 'recorder' },
      category: 'recording.export.completed',
      data: { exportId: 'exp-1', fileBytes: 1_000, deviceId: DEVICE, notifyTargetIds: ['tgt-1'] },
    })
    await h.settle()
    await vi.advanceTimersByTimeAsync(70_000)
    const refused = h.linesOf(
      'export picker notification refused by the notification queue — not enqueued',
    )
    expect(refused).toHaveLength(1)
    expect(refused[0]?.tags['deviceId']).toBe(DEVICE)
    expect(refused[0]?.meta['targetIds']).toEqual(['tgt-1'])
    expect(outboxIds(h.world)).toHaveLength(0)
  })

  it('a partial refusal: the stored target is named reached, the refused one is named, nothing says both were', async () => {
    let armed = false
    let outboxWrites = 0
    h = makeHarness({
      targets: [
        { id: 'tgt-1', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
        { id: 'tgt-2', addonId: 'notifiers', name: 'tablet', kind: 'ntfy', enabled: true },
      ],
      world: withNcFaults(makeNcRecords(), {
        write: (kind) => {
          if (kind !== 'outbox' || !armed) return null
          outboxWrites += 1
          return outboxWrites >= 2 ? 'disk full' : null
        },
      }),
    })
    await boot(h, rule({ targets: [{ targetId: 'tgt-1' }, { targetId: 'tgt-2' }] }))
    h.outlooks.set('trk-1', { final: true })
    h.center.onObjectEventPersisted(event({ trackId: 'trk-1' }))
    await h.settle()
    armed = true
    await h.tick(T0 + 5_000)
    expect(outboxIds(h.world)).toHaveLength(1)
    const refused = h.linesOf('grouped window closed — the notification queue refused rows')
    expect(refused).toHaveLength(1)
    expect(refused[0]?.meta['refusedTargets']).toEqual(['tgt-2'])
    expect(refused[0]?.meta['reachedTargets']).toEqual(['tgt-1'])
    const closed = h.linesOf('grouped window closed')
    expect(closed[0]?.meta['targetIds']).toEqual(['tgt-1'])
    expect(closed[0]?.meta['refusedTargets']).toEqual(['tgt-2'])
    // The refused row is the queue's: when the store is back it is written under its own id, so
    // the stored target is not sent twice and the refused one is not lost.
    armed = false
    await vi.advanceTimersByTimeAsync(1_500)
    expect(outboxIds(h.world)).toHaveLength(2)
    expect(new Set(outboxIds(h.world)).size).toBe(2)
  })
})
