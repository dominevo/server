/**
 * A notification to a sent-once target (a group) is attempted ONCE: a failed or a timed-out
 * attempt ends the row as dead, with the reason, and is never retried. Any other target keeps
 * the retry with backoff.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { type NcDeliverResult, NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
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

interface Harness {
  readonly world: InMemoryRecords
  readonly outbox: NcOutbox
  readonly calls: { count: number }
}

function makeHarness(sentOnce: boolean, deliver: () => Promise<NcDeliverResult>): Harness {
  const world = makeNcRecords()
  const calls = { count: 0 }
  const outbox = new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async () => {
      calls.count += 1
      return deliver()
    },
    now: () => 100_000,
    backoffBaseMs: 5_000,
    deliveryAbandonMs: 20,
    deliveryDeadlineMs: 10,
    targetSentOnce: () => sentOnce,
  })
  return { world, outbox, calls }
}

const FAILED: () => Promise<NcDeliverResult> = async () => ({
  ok: false,
  error: 'member down',
  permanent: false,
})
const NEVER_SETTLES: () => Promise<NcDeliverResult> = () => new Promise<NcDeliverResult>(() => {})

describe('a sent-once target (group)', () => {
  it('a timed-out attempt ends the row and is not retried', async () => {
    const h = makeHarness(true, NEVER_SETTLES)
    await h.outbox.enqueue([makeInput()])
    await h.outbox.drainOnce()
    const row = ncTable(h.world, 'outbox')!.get(ROW_ID)!
    expect(row['status']).toBe('dead')
    expect(row['attempts']).toBe(1)
    expect(String(row['lastError'])).toContain('not retried: group target')
    expect(h.outbox.pendingCount()).toBe(0)
  })

  it('a failed attempt ends the row and is not retried', async () => {
    const h = makeHarness(true, FAILED)
    await h.outbox.enqueue([makeInput()])
    await h.outbox.drainOnce()
    const row = ncTable(h.world, 'outbox')!.get(ROW_ID)!
    expect(row['status']).toBe('dead')
    expect(String(row['lastError'])).toContain('member down')
    await h.outbox.drainOnce()
    expect(h.calls.count).toBe(1)
  })
})

describe('any other target', () => {
  it('a failed attempt stays pending with a backoff, as before', async () => {
    const h = makeHarness(false, FAILED)
    await h.outbox.enqueue([makeInput()])
    await h.outbox.drainOnce()
    const row = ncTable(h.world, 'outbox')!.get(ROW_ID)!
    expect(row['status']).toBe('pending')
    expect(row['attempts']).toBe(1)
    expect(row['nextAttemptAt']).toBe(105_000)
  })

  it('a timed-out attempt stays pending, as before', async () => {
    const h = makeHarness(false, NEVER_SETTLES)
    await h.outbox.enqueue([makeInput()])
    await h.outbox.drainOnce()
    expect(ncTable(h.world, 'outbox')!.get(ROW_ID)!['status']).toBe('pending')
  })
})
