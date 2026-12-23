/**
 * planning#1505 — a grouped close whose outbox write is refused. The window is already out of
 * its buffer, so the pass offers the refused rows again a moment later (rows already stored
 * are dedup hits, nothing goes out twice); a store that stays down is an ERROR on the record,
 * never the "every row already existed" line, and the member is not stamped as notified.
 */
import { afterEach, describe, expect, it } from 'vitest'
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
  afterEach(async () => {
    await h.center.stop()
  })

  it('a hiccup of the store: the refused row is written on the in-pass retry, once', async () => {
    h = faultyHarness({ left: 1 })
    await closeOneWindow(h)
    expect(outboxIds(h.world)).toHaveLength(1)
    expect(h.linesOf('grouped window closed')).toHaveLength(1)
    expect(
      h.linesOf('grouped window closed — every row already existed, nothing new enqueued'),
    ).toHaveLength(0)
    expect(h.linesOf('grouped window closed — the notification queue refused rows')).toHaveLength(0)
  })

  it('a store that stays down: an error naming the device, no row, never "already existed"', async () => {
    h = faultyHarness({ left: 100 })
    await closeOneWindow(h)
    expect(outboxIds(h.world)).toHaveLength(0)
    const refused = h.linesOf('grouped window closed — the notification queue refused rows')
    expect(refused).toHaveLength(1)
    expect(refused[0]?.tags['deviceId']).toBe(DEVICE)
    expect(
      h.linesOf('grouped window closed — every row already existed, nothing new enqueued'),
    ).toHaveLength(0)
  })

  it('an instant rule whose row the store refuses: an error on the device, the next event writes it', async () => {
    const failures = { left: 1 }
    h = faultyHarness(failures)
    await boot(h, rule({ groupingSec: undefined }))
    h.outlooks.set('trk-1', { final: true })
    h.center.onObjectEventPersisted(event({ trackId: 'trk-1' }))
    await h.settle()
    expect(outboxIds(h.world)).toHaveLength(0)
    const refused = h.linesOf('notification row refused by the queue — not enqueued')
    expect(refused).toHaveLength(1)
    expect(refused[0]?.tags['deviceId']).toBe(DEVICE)

    h.setNow(T0 + 1_000)
    h.center.onObjectEventPersisted(event({ trackId: 'trk-1', timestamp: T0 + 1_000 }))
    await h.settle()
    expect(outboxIds(h.world)).toHaveLength(1)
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
    const refused = h.linesOf(
      'export picker notification refused by the notification queue — not enqueued',
    )
    expect(refused).toHaveLength(1)
    expect(refused[0]?.tags['deviceId']).toBe(DEVICE)
    expect(refused[0]?.meta['targetIds']).toEqual(['tgt-1'])
    expect(outboxIds(h.world)).toHaveLength(0)
  })
})
