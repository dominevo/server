/**
 * `nc.discardPending` (planning#986): every PENDING row of one rule becomes dead, in one write;
 * other rules and terminal rows are untouched. Admin-only.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { ncRecordKinds } from '../record-kinds.js'
import { makeNcActionHandlers, ncActions } from '../nc-actions.js'
import { NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
import { NcRuleAiStore } from '../rule-ai-store.js'
import { NcRuleStore } from '../rule-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

function input(ruleId: string, n: number): NcOutboxEnqueueInput {
  return {
    ruleId,
    targetId: 'phone',
    deviceId: 3,
    recordKind: 'object-event',
    recordId: `ev-${ruleId}-${n}`,
    trackId: `t-${ruleId}-${n}`,
    payload: {
      ruleName: ruleId,
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId: 3,
        trackId: `t-${n}`,
        eventId: `e-${n}`,
        className: 'person',
        zones: [],
        timestamp: 1_000 + n,
      },
    },
  }
}

function setup() {
  const world = makeNcRecords()
  const logs: string[] = []
  const logger = { ...makeSilentLogger(), info: (m: string) => void logs.push(m) }
  const outbox = new NcOutbox({
    records: world.records,
    logger,
    deliver: async () => ({ ok: true }),
    now: () => 10_000,
  })
  const handlers = makeNcActionHandlers({
    ruleStore: new NcRuleStore({
      kind: world.records.kind(ncRecordKinds.rules),
      logger: makeSilentLogger(),
    }),
    ruleAiStore: new NcRuleAiStore({
      kind: world.records.kind(ncRecordKinds['rule-ai']),
      logger,
    }),
    logger,
    listCallerTargetIds: async () => [],
    snooze: {
      list: () => [],
      create: async () => Promise.reject(new Error('n/a')),
      cancel: async () => undefined,
    },
    discardPending: (ruleId) => outbox.discardPending(ruleId, 'discarded by operator'),
  })
  return { outbox, handlers, logs }
}

describe('nc.discardPending', () => {
  it('is declared admin-only and refuses a non-admin', async () => {
    expect(ncActions['nc.discardPending'].auth).toBe('admin')
    const { handlers } = setup()
    await expect(
      handlers['nc.discardPending']({ ruleId: 'A' }, { userId: 'u', isAdmin: false }),
    ).rejects.toThrow(/admin/)
  })

  it('kills the pending rows of that rule only, and counts them', async () => {
    const { outbox, handlers, logs } = setup()
    await outbox.enqueue([input('A', 0), input('A', 1), input('A', 2), input('B', 0)])
    // A-0 is delivered (sent) before the discard
    await outbox.drainOnce()
    await outbox.enqueue([input('A', 3), input('A', 4), input('B', 1)])
    const result = await handlers['nc.discardPending'](
      { ruleId: 'A' },
      { userId: 'admin', isAdmin: true },
    )
    expect(result).toEqual({ discarded: 2 })
    expect(logs.some((m) => m.includes('discarded'))).toBe(true)
    const history = await outbox.queryHistory({ limit: 100 })
    const a = history.filter((e) => e.ruleId === 'A')
    expect(a.filter((e) => e.status === 'sent')).toHaveLength(3)
    const dead = a.filter((e) => e.status === 'dead')
    expect(dead).toHaveLength(2)
    expect(dead.every((e) => e.lastError === 'discarded by operator')).toBe(true)
    expect(outbox.pendingEntries().map((e) => e.ruleId)).toEqual(['B'])
    const b = history.filter((e) => e.ruleId === 'B')
    expect(b.map((e) => e.status).sort()).toEqual(['pending', 'sent'])
  })

  it('kills folded members and group summaries too', async () => {
    const { outbox, handlers } = setup()
    await outbox.enqueue([input('A', 1)])
    const held = outbox.pendingEntries().map((e) => e.id)
    await outbox.commitGrouped([input('A', 90)], held)
    const result = await handlers['nc.discardPending'](
      { ruleId: 'A' },
      { userId: 'admin', isAdmin: true },
    )
    expect(result.discarded).toBe(2)
    expect(outbox.pendingCount()).toBe(0)
  })
})
