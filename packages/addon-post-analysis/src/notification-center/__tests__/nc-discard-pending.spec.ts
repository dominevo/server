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
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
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

  it('kills the pending rows of every rule when no rule is named', async () => {
    const { outbox, handlers } = setup()
    await outbox.enqueue([input('A', 0), input('B', 0), input('C', 0)])
    const result = await handlers['nc.discardPending']({}, { userId: 'admin', isAdmin: true })
    expect(result).toEqual({ discarded: 3 })
    expect(outbox.pendingCount()).toBe(0)
    const history = await outbox.queryHistory({ limit: 100 })
    expect(history.every((e) => e.status === 'dead')).toBe(true)
  })

  it('discards more rows than one store batch holds, without batch-too-large', async () => {
    const { outbox, handlers } = setup()
    await outbox.enqueue(Array.from({ length: 1200 }, (_, i) => input(i % 2 === 0 ? 'A' : 'B', i)))
    expect(outbox.pendingCount()).toBe(1200)
    const result = await handlers['nc.discardPending']({}, { userId: 'admin', isAdmin: true })
    expect(result).toEqual({ discarded: 1200 })
    expect(outbox.pendingCount()).toBe(0)
    expect(await outbox.queryHistory({ status: 'pending', limit: 10 })).toHaveLength(0)
  })

  it('discards pending rows the outbox never loaded (present only in the store)', async () => {
    const world = makeNcRecords()
    const deps = {
      records: world.records,
      logger: makeSilentLogger(),
      deliver: async () => ({ ok: true as const }),
      now: () => 10_000,
    }
    const writer = new NcOutbox(deps)
    await writer.enqueue([input('A', 0), input('A', 1), input('B', 0)])
    // A fresh process: nothing loaded, so the rows exist only in the store.
    const respawned = new NcOutbox(deps)
    expect(respawned.pendingCount()).toBe(0)
    expect(await respawned.discardPending('A', 'discarded by operator')).toBe(2)
    const rows = await respawned.queryHistory({ limit: 10 })
    expect(rows.filter((e) => e.ruleId === 'A').every((e) => e.status === 'dead')).toBe(true)
    expect(rows.find((e) => e.ruleId === 'B')?.status).toBe('pending')
    expect(await respawned.discardPending(undefined, 'discarded by operator')).toBe(1)
    expect(await respawned.discardPending(undefined, 'discarded by operator')).toBe(0)
  })

  it('a page of unparseable rows does not end the sweep: a valid row behind it is discarded', async () => {
    const world = makeNcRecords()
    const deps = {
      records: world.records,
      logger: makeSilentLogger(),
      deliver: async () => ({ ok: true as const }),
      now: () => 10_000,
    }
    await new NcOutbox(deps).enqueue([input('A', 0)])
    const kind = world.records.kind(ncDurableRecordKinds.outbox)
    await kind.putMany(
      Array.from({ length: 600 }, (_, i) => ({
        id: `junk-${i}`,
        deviceId: 3,
        data: { ruleId: 'A', status: 'pending', createdAt: 50_000 + i },
      })),
    )
    const respawned = new NcOutbox(deps)
    expect(await respawned.discardPending('A', 'discarded by operator')).toBe(1)
    expect(await respawned.queryHistory({ status: 'pending', limit: 10 })).toHaveLength(0)
  })

  it('a failed write puts the rows back into pending and throws', async () => {
    const world = makeNcRecords()
    let failing = false
    const kindOf = world.records.kind.bind(world.records)
    const records = new Proxy(world.records, {
      get(target, prop) {
        if (prop !== 'kind') return Reflect.get(target, prop)
        return (...args: Parameters<typeof kindOf>) => {
          const handle = kindOf(...args)
          return new Proxy(handle, {
            get(h, p) {
              const value = Reflect.get(h, p)
              if (p === 'putMany' && failing) {
                return async () => Promise.reject(new Error('disk full'))
              }
              return typeof value === 'function' ? value.bind(h) : value
            },
          })
        }
      },
    })
    const outbox = new NcOutbox({
      records,
      logger: makeSilentLogger(),
      deliver: async () => ({ ok: true }),
      now: () => 10_000,
    })
    await outbox.enqueue([input('A', 0), input('A', 1)])
    failing = true
    await expect(outbox.discardPending('A', 'discarded by operator')).rejects.toThrow(/disk full/)
    expect(outbox.pendingCount()).toBe(2)
    failing = false
    expect(await outbox.discardPending('A', 'discarded by operator')).toBe(2)
  })
})
