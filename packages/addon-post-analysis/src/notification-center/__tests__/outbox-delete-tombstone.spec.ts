/**
 * planning#1263: a delivery deleted by its recipient stays deleted across a restart. The boot
 * reconcile replays the persisted events since the watermark and `enqueue` UPSERTS, so without
 * a durable tombstone the replay would insert the row again and the person would be notified
 * again. Disarm: make `deleteEntry` remove the row (no tombstone) -> every restart case fails;
 * stop `pruneBefore` collecting tombstones -> the prune case fails.
 */
import { describe, expect, it } from 'vitest'
import { NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const T0 = 1_000_000
const DAY = 24 * 3600_000

function input(): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 104,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 't1',
    payload: {
      ruleName: 'Garden',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId: 104,
        trackId: 't1',
        eventId: 'ev-1',
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
  }
}

function boot(world: ReturnType<typeof makeNcRecords>, clock: { now: number }): NcOutbox {
  return new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: false, error: 'later', permanent: false }),
    now: () => clock.now,
    backoffBaseMs: 1_000,
    backoffCapMs: 1_000,
  })
}

describe('a deleted delivery across a restart', () => {
  it('is not re-enqueued by the replay, with the horizon loaded or still cold', async () => {
    const world = makeNcRecords()
    const clock = { now: T0 }
    const first = boot(world, clock)
    await first.enqueue([input()])
    const id = first.pendingEntries()[0]?.id ?? ''
    expect(await first.deleteEntry(id)).toBe(true)

    for (const loaded of [true, false]) {
      const restarted = boot(world, clock)
      if (loaded) await restarted.load()
      expect(await restarted.enqueue([input()])).toBe(0)
      expect(restarted.pendingCount()).toBe(0)
      expect(await restarted.getEntry(id)).toBeNull()
    }
  })

  it('leaves no entry in history, last-run or pending reads', async () => {
    const world = makeNcRecords()
    const clock = { now: T0 }
    const first = boot(world, clock)
    await first.enqueue([input()])
    const id = first.pendingEntries()[0]?.id ?? ''
    await first.deleteEntry(id)
    const restarted = boot(world, clock)
    await restarted.load()
    expect(restarted.pendingCount()).toBe(0)
    expect(restarted.hasEntry(id)).toBe(true)
    expect(await restarted.tryQueryRecentPersisted(0)).toEqual([])
  })

  it('the tombstone is collected at the dedup horizon, after which the id is free again', async () => {
    const world = makeNcRecords()
    const clock = { now: T0 }
    const first = boot(world, clock)
    await first.enqueue([input()])
    const id = first.pendingEntries()[0]?.id ?? ''
    await first.deleteEntry(id)
    expect(ncTable(world, 'outbox').has(id)).toBe(true)
    expect(await first.pruneBefore(T0 - 1)).toBe(0)
    expect(await first.pruneBefore(T0 + 8 * DAY)).toBe(1)
    expect(ncTable(world, 'outbox').has(id)).toBe(false)
  })
})
