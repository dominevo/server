/**
 * `nc.listHistory` — a person reads only deliveries addressed to a target they own.
 * Proves the fail-closed ownership filter (another user's deliveries never come back, admin included),
 * the bounded paging behind a per-target-blind outbox, and the action's caller gate.
 */
import type { NcHistoryEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeNcActionHandlers, ncActions, type NcActionDeps } from '../nc-actions.js'
import { listOwnHistory, type OwnHistoryDeps } from '../own-history.js'
import { NcRuleAiStore } from '../rule-ai-store.js'
import { NcRuleStore } from '../rule-store.js'
import { ncRecordKinds } from '../record-kinds.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords } from './support/nc-test-deps.js'

function entry(id: number, targetId: string): NcHistoryEntry {
  return {
    id: `h${id}`,
    ruleId: 'r1',
    ruleName: 'Rule',
    delivery: 'immediate',
    targetId,
    deviceId: 1,
    recordKind: 'object-event',
    recordId: `rec${id}`,
    status: 'sent',
    attempts: 1,
    createdAt: 1_000_000 - id,
    updatedAt: 1_000_000 - id,
    subject: { className: 'person', zones: [], timestamp: 1_000_000 - id },
  }
}

/** A newest-first outbox of `rows`, honouring `until` and `limit` like the real query. */
function outbox(rows: readonly NcHistoryEntry[]): Pick<OwnHistoryDeps, 'readBatch'> {
  return {
    readBatch: async (q) =>
      rows.filter((r) => q.until === undefined || r.createdAt <= q.until).slice(0, q.limit),
  }
}

describe('listOwnHistory', () => {
  it('never returns a row addressed to a target the caller does not own', async () => {
    const rows = [entry(1, 'mine'), entry(2, 'theirs'), entry(3, 'mine'), entry(4, 'theirs')]
    const out = await listOwnHistory(
      { ...outbox(rows), ownTargetIds: async () => ['mine'] },
      { limit: 100 },
    )
    expect(out.map((e) => e.targetId)).toEqual(['mine', 'mine'])
  })

  it('returns nothing, and never reads the outbox, for a caller who owns no target', async () => {
    let reads = 0
    const out = await listOwnHistory(
      {
        readBatch: async () => {
          reads += 1
          return [entry(1, 'theirs')]
        },
        ownTargetIds: async () => [],
      },
      { limit: 100 },
    )
    expect(out).toEqual([])
    expect(reads).toBe(0)
  })

  it('pages past a wall of other people rows to reach the caller own, newest first', async () => {
    const rows = [
      ...Array.from({ length: 1200 }, (_v, i) => entry(i + 1, 'theirs')),
      entry(1300, 'mine'),
      entry(1301, 'mine'),
    ]
    const out = await listOwnHistory(
      { ...outbox(rows), ownTargetIds: async () => ['mine'] },
      { limit: 10 },
    )
    expect(out.map((e) => e.id)).toEqual(['h1300', 'h1301'])
  })

  it('stops at the limit', async () => {
    const rows = Array.from({ length: 30 }, (_v, i) => entry(i + 1, 'mine'))
    const out = await listOwnHistory(
      { ...outbox(rows), ownTargetIds: async () => ['mine'] },
      { limit: 5 },
    )
    expect(out).toHaveLength(5)
  })
})

describe('nc.listHistory action', () => {
  async function handlers(): Promise<ReturnType<typeof makeNcActionHandlers>> {
    const world = makeNcRecords()
    const rows = [entry(1, 'u1-target'), entry(2, 'u2-target'), entry(3, 'u1-target')]
    const deps: NcActionDeps = {
      ruleStore: new NcRuleStore({
        kind: world.records.kind(ncRecordKinds.rules),
        logger: makeSilentLogger(),
        newId: () => 'r',
      }),
      ruleAiStore: new NcRuleAiStore({
        kind: world.records.kind(ncRecordKinds['rule-ai']),
        logger: makeSilentLogger(),
      }),
      logger: makeSilentLogger(),
      listCallerTargetIds: async (userId) =>
        userId === 'u1' ? ['u1-target'] : userId === 'u2' ? ['u2-target'] : [],
      listOwnHistory: (own, query) => listOwnHistory({ ...outbox(rows), ownTargetIds: own }, query),
      snooze: {
        list: () => [],
        create: async () => {
          throw new Error('unused')
        },
        cancel: async () => {},
      },
    }
    return makeNcActionHandlers(deps)
  }

  it('is a viewer action that requires a caller', () => {
    expect(ncActions['nc.listHistory'].auth).toBe('viewer')
    expect(ncActions['nc.listHistory'].caller).toBe('required')
  })

  it("returns the caller's deliveries only, and an admin gets no one else's", async () => {
    const h = await handlers()
    const u1 = await h['nc.listHistory']({ limit: 100 }, { userId: 'u1', isAdmin: false })
    expect(u1.entries.map((e) => e.targetId)).toEqual(['u1-target', 'u1-target'])
    const u2 = await h['nc.listHistory']({ limit: 100 }, { userId: 'u2', isAdmin: false })
    expect(u2.entries.map((e) => e.targetId)).toEqual(['u2-target'])
    const admin = await h['nc.listHistory']({ limit: 100 }, { userId: 'admin1', isAdmin: true })
    expect(admin.entries).toEqual([])
  })

  it('refuses a missing caller', async () => {
    const h = await handlers()
    await expect(h['nc.listHistory']({ limit: 10 }, undefined)).rejects.toThrow(/forbidden|caller/i)
  })
})
