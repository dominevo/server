/**
 * planning#1406: a notification to a group whose member's push certainly never left stays pending
 * and is retried with the direct target's backoff and attempt bound, naming ONLY those members.
 * The members to send again travel on the row, so the retry survives a restart. A failure of
 * unknown outcome keeps the sent-once rule (the row ends).
 *
 * Disarm: let the outbox ignore `retry` (the old sent-once branch) -> every case but the last fails.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  type NcDeliverResult,
  NcOutbox,
  type NcOutboxEntry,
  type NcOutboxEnqueueInput,
} from '../outbox.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const ROW_ID = 'rule-1:trk-1:tgt-1'

function makeInput(): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 104,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    payload: {
      ruleName: 'r',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId: 104,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'person',
        zones: [],
        timestamp: 1_000,
      },
    },
  }
}

const clock = { now: 100_000 }

function boot(
  world: InMemoryRecords,
  deliver: (entry: NcOutboxEntry) => Promise<NcDeliverResult>,
  maxAttempts = 8,
): NcOutbox {
  return new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver,
    now: () => clock.now,
    backoffBaseMs: 5_000,
    maxAttempts,
    targetSentOnce: () => true,
  })
}

function partial(members: readonly string[], reached: boolean): NcDeliverResult {
  return {
    ok: false,
    error: 'member down',
    permanent: false,
    retry: { members, reached, clean: true },
  }
}

describe('a group row with members whose push never left', () => {
  it('stays pending with the members on the row and the direct target backoff', async () => {
    clock.now = 100_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => partial(['b'], true))
    await outbox.enqueue([makeInput()])
    await outbox.drainOnce()
    const row = ncTable(world, 'outbox')!.get(ROW_ID)!
    expect(row['status']).toBe('pending')
    expect(row['attempts']).toBe(1)
    expect(row['nextAttemptAt']).toBe(105_000)
    expect(row['lastError']).toBe('member down')
    expect(row['payload']).toMatchObject({
      memberRetry: { members: ['b'], reached: true, clean: true },
    })
  })

  it('the next attempt hands the members to the delivery, and a restart keeps them', async () => {
    clock.now = 100_000
    const world = makeNcRecords()
    const first = boot(world, async () => partial(['b'], true))
    await first.enqueue([makeInput()])
    await first.drainOnce()
    clock.now = 106_000
    const seen: NcOutboxEntry[] = []
    const restarted = boot(world, async (entry) => {
      seen.push(entry)
      return { ok: true, delivered: true }
    })
    await restarted.load()
    await restarted.drainOnce()
    expect(seen).toHaveLength(1)
    expect(seen[0]?.payload.memberRetry).toEqual({ members: ['b'], reached: true, clean: true })
    expect(ncTable(world, 'outbox')!.get(ROW_ID)!['status']).toBe('sent')
  })

  it('at the attempt bound a row whose other members got it is sent, not dead', async () => {
    clock.now = 100_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => partial(['b'], true), 1)
    await outbox.enqueue([makeInput()])
    await outbox.drainOnce()
    const row = ncTable(world, 'outbox')!.get(ROW_ID)!
    expect(row['status']).toBe('sent')
    // Not delivered everywhere: it must not cover another rule's row (planning#1481), and the
    // member and its reason stay on the row.
    expect(row['payload']).not.toHaveProperty('deliveredAt')
    expect(row['lastError']).toBe('member down')
  })

  it('at the attempt bound a row nobody got is dead', async () => {
    clock.now = 100_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => partial(['b'], false), 1)
    await outbox.enqueue([makeInput()])
    await outbox.drainOnce()
    expect(ncTable(world, 'outbox')!.get(ROW_ID)!['status']).toBe('dead')
  })

  it('a failure with no member to retry ends the row as before', async () => {
    clock.now = 100_000
    const world = makeNcRecords()
    const outbox = boot(world, async () => ({ ok: false, error: 'boom', permanent: false }))
    await outbox.enqueue([makeInput()])
    await outbox.drainOnce()
    const row = ncTable(world, 'outbox')!.get(ROW_ID)!
    expect(row['status']).toBe('dead')
    expect(String(row['lastError'])).toContain('not retried: group target')
  })
})
