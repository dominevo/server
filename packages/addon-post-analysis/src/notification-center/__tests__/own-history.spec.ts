/**
 * `nc.listHistory` — a person reads only deliveries addressed to a target they own.
 * Proves the fail-closed ownership filter (another user's deliveries never come back, admin included),
 * the bounded paging behind a per-target-blind outbox, and the action's caller gate.
 */
import type { NcHistoryEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeNcActionHandlers, ncActions, type NcActionDeps } from '../nc-actions.js'
import { listOwnHistory, OWN_HISTORY_MAX_BATCHES, type OwnHistoryDeps } from '../own-history.js'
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
    expect(out.entries.map((e) => e.targetId)).toEqual(['mine', 'mine'])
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
    expect(out).toEqual({ entries: [], truncated: false })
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
    expect(out.entries.map((e) => e.id)).toEqual(['h1300', 'h1301'])
    expect(out.truncated).toBe(false)
  })

  it('stops at the limit', async () => {
    const rows = Array.from({ length: 30 }, (_v, i) => entry(i + 1, 'mine'))
    const out = await listOwnHistory(
      { ...outbox(rows), ownTargetIds: async () => ['mine'] },
      { limit: 5 },
    )
    expect(out.entries).toHaveLength(5)
    expect(out.truncated).toBe(false)
  })
})

describe('listOwnHistory scan bound and ties', () => {
  /** `n` rows sharing ONE millisecond, ids `t000…`, newest id first like the page order. */
  const sameMs = (n: number, ms: number, targetId: string): NcHistoryEntry[] =>
    Array.from({ length: n }, (_v, i) => ({
      ...entry(0, targetId),
      id: `t${String(n - i).padStart(4, '0')}`,
      createdAt: ms,
      updatedAt: ms,
    }))

  it('says so when the scan stops at its bound with older rows unread', async () => {
    const rows = Array.from({ length: OWN_HISTORY_MAX_BATCHES * 500 + 10 }, (_v, i) => ({
      ...entry(0, 'theirs'),
      id: `x${i}`,
      createdAt: 5_000_000 - i,
    }))
    const out = await listOwnHistory(
      { ...outbox(rows), ownTargetIds: async () => ['mine'] },
      { limit: 10 },
    )
    expect(out.entries).toEqual([])
    expect(out.truncated).toBe(true)
  })

  it('does not skip rows that share the millisecond a batch is cut at', async () => {
    // 300 newer rows, then 400 sharing one millisecond: the 500-row batch ends INSIDE that millisecond.
    const newer = Array.from({ length: 300 }, (_v, i) => ({
      ...entry(0, i % 5 === 0 ? 'mine' : 'theirs'),
      id: `n${String(i).padStart(4, '0')}`,
      createdAt: 2_100_000 - i,
    }))
    const tie = sameMs(400, 2_000_000, 'theirs').map((r, i) =>
      i % 7 === 0 ? { ...r, targetId: 'mine' } : r,
    )
    const rows = [...newer, ...tie]
    const out = await listOwnHistory(
      { ...outbox(rows), ownTargetIds: async () => ['mine'] },
      { limit: 500 },
    )
    const expected = rows.filter((r) => r.targetId === 'mine').map((r) => r.id)
    expect(out.entries.map((e) => e.id)).toEqual(expected)
    expect(out.truncated).toBe(false)
  })

  it('reports truncation when one millisecond holds more rows than a batch can split', async () => {
    const rows = sameMs(600, 2_000_000, 'mine')
    const out = await listOwnHistory(
      { ...outbox(rows), ownTargetIds: async () => ['mine'] },
      { limit: 1000 },
    )
    expect(out.truncated).toBe(true)
  })

  it('pages through a shared millisecond with the (createdAt, id) cursor and loses nothing', async () => {
    const rows = sameMs(12, 3_000_000, 'mine')
    const deps = { ...outbox(rows), ownTargetIds: async () => ['mine'] }
    const first = await listOwnHistory(deps, { limit: 5 })
    const last = first.entries[first.entries.length - 1]
    if (last === undefined) throw new Error('empty page')
    const second = await listOwnHistory(deps, {
      limit: 20,
      until: last.createdAt,
      untilId: last.id,
    })
    const all = [...first.entries, ...second.entries].map((e) => e.id)
    expect(all).toEqual(rows.map((r) => r.id))
    expect(new Set(all).size).toBe(12)
  })
})

/** A newest-first outbox that applies the indexed filters like the store does, and records every batch asked. */
function filteringOutbox(rows: readonly NcHistoryEntry[]): {
  readonly deps: Pick<OwnHistoryDeps, 'readBatch'>
  readonly asked: Parameters<OwnHistoryDeps['readBatch']>[0][]
} {
  const asked: Parameters<OwnHistoryDeps['readBatch']>[0][] = []
  return {
    asked,
    deps: {
      readBatch: async (q) => {
        asked.push(q)
        return rows
          .filter(
            (r) =>
              (q.ruleIds === undefined || q.ruleIds.includes(r.ruleId)) &&
              (q.deviceIds === undefined || q.deviceIds.includes(r.deviceId)) &&
              (q.statuses === undefined || q.statuses.includes(r.status)) &&
              (q.since === undefined || r.createdAt >= q.since) &&
              (q.until === undefined || r.createdAt <= q.until),
          )
          .slice(0, q.limit)
      },
    },
  }
}

function variant(id: number, patch: Partial<NcHistoryEntry>): NcHistoryEntry {
  return { ...entry(id, 'mine'), ...patch }
}

describe('listOwnHistory filters', () => {
  const own = async (): Promise<readonly string[]> => ['mine', 'mine2']
  const rows = [
    variant(1, {
      ruleId: 'r1',
      deviceId: 1,
      status: 'sent',
      recordKind: 'object-event',
    }),
    variant(2, {
      ruleId: 'r2',
      deviceId: 2,
      status: 'dead',
      recordKind: 'track-end',
    }),
    variant(3, {
      ruleId: 'r1',
      deviceId: 2,
      status: 'sent',
      recordKind: 'track-end',
    }),
    variant(4, {
      ruleId: 'r1',
      deviceId: 1,
      status: 'pending',
      recordKind: 'object-event',
    }),
    variant(5, {
      ruleId: 'r2',
      deviceId: 1,
      status: 'sent',
      recordKind: 'system-event',
      targetId: 'mine2',
    }),
    variant(6, {
      ruleId: 'r1',
      deviceId: 1,
      status: 'sent',
      recordKind: 'object-event',
      targetId: 'theirs',
    }),
  ]
  const ids = (e: readonly NcHistoryEntry[]): string[] => e.map((r) => r.id)

  it('pushes rule, camera, status and the window to the store query, before the limit', async () => {
    const { deps, asked } = filteringOutbox(rows)
    await listOwnHistory(
      { ...deps, ownTargetIds: own },
      {
        ruleIds: ['r1'],
        deviceIds: [2],
        statuses: ['sent'],
        since: 5,
        until: 9_999_999,
        limit: 10,
      },
    )
    expect(asked[0]).toMatchObject({
      ruleIds: ['r1'],
      deviceIds: [2],
      statuses: ['sent'],
      since: 5,
      until: 9_999_999,
    })
  })

  it('filters by each field', async () => {
    const { deps } = filteringOutbox(rows)
    const run = async (q: Partial<Parameters<typeof listOwnHistory>[1]>): Promise<string[]> =>
      ids((await listOwnHistory({ ...deps, ownTargetIds: own }, { limit: 50, ...q })).entries)
    expect(await run({ ruleIds: ['r2'] })).toEqual(['h2', 'h5'])
    expect(await run({ deviceIds: [2] })).toEqual(['h2', 'h3'])
    expect(await run({ statuses: ['sent'] })).toEqual(['h1', 'h3', 'h5'])
    expect(await run({ kinds: ['track-end'] })).toEqual(['h2', 'h3'])
    expect(await run({ targetIds: ['mine2'] })).toEqual(['h5'])
    // the window: fire times are 1_000_000 - id, so since keeps the newer (lower id)
    expect(await run({ since: 1_000_000 - 3 })).toEqual(['h1', 'h2', 'h3'])
    expect(await run({ until: 1_000_000 - 4 })).toEqual(['h4', 'h5'])
  })

  it('combines filters as AND', async () => {
    const { deps } = filteringOutbox(rows)
    const out = await listOwnHistory(
      { ...deps, ownTargetIds: own },
      { ruleIds: ['r1'], kinds: ['object-event'], statuses: ['sent'], limit: 50 },
    )
    expect(ids(out.entries)).toEqual(['h1'])
  })

  it('pages a filtered result with the cursor and loses nothing', async () => {
    const many = Array.from({ length: 40 }, (_v, i) =>
      variant(i + 1, {
        recordKind: i % 2 === 0 ? 'track-end' : 'object-event',
      }),
    )
    const { deps } = filteringOutbox(many)
    const filter = { kinds: ['track-end' as const] }
    const first = await listOwnHistory({ ...deps, ownTargetIds: own }, { ...filter, limit: 8 })
    const last = first.entries[first.entries.length - 1]
    if (last === undefined) throw new Error('empty page')
    const rest = await listOwnHistory(
      { ...deps, ownTargetIds: own },
      { ...filter, limit: 50, until: last.createdAt, untilId: last.id },
    )
    const all = [...first.entries, ...rest.entries]
    expect(all.every((e) => e.recordKind === 'track-end')).toBe(true)
    expect(ids(all)).toEqual(many.filter((r) => r.recordKind === 'track-end').map((r) => r.id))
  })

  it('a targetId filter cannot widen the own set', async () => {
    const { deps } = filteringOutbox(rows)
    const out = await listOwnHistory(
      { ...deps, ownTargetIds: own },
      { targetIds: ['theirs'], limit: 50 },
    )
    expect(out.entries).toEqual([])
  })

  it('reports truncation when a narrow in-scan filter ends the scan at its bound', async () => {
    const wall = Array.from({ length: OWN_HISTORY_MAX_BATCHES * 500 + 10 }, (_v, i) => ({
      ...entry(0, 'mine'),
      id: `x${i}`,
      createdAt: 5_000_000 - i,
    }))
    const { deps } = filteringOutbox(wall)
    const out = await listOwnHistory(
      { ...deps, ownTargetIds: own },
      { kinds: ['track-end'], limit: 10 },
    )
    expect(out.entries).toEqual([])
    expect(out.truncated).toBe(true)
  })

  it('accepts several values per filter, as a set', async () => {
    const { deps } = filteringOutbox(rows)
    const run = async (q: Partial<Parameters<typeof listOwnHistory>[1]>): Promise<string[]> =>
      ids((await listOwnHistory({ ...deps, ownTargetIds: own }, { limit: 50, ...q })).entries)
    expect(await run({ ruleIds: ['r1', 'r2'] })).toEqual(['h1', 'h2', 'h3', 'h4', 'h5'])
    expect(await run({ statuses: ['dead', 'pending'] })).toEqual(['h2', 'h4'])
    expect(await run({ kinds: ['track-end', 'system-event'] })).toEqual(['h2', 'h3', 'h5'])
    expect(await run({ deviceIds: [1, 2], targetIds: ['mine2', 'theirs'] })).toEqual(['h5'])
  })

  it('a truncated, empty filtered page still advances: it names where to resume', async () => {
    const wall = Array.from({ length: OWN_HISTORY_MAX_BATCHES * 500 + 700 }, (_v, i) => ({
      ...entry(0, 'mine'),
      id: `x${String(i).padStart(6, '0')}`,
      createdAt: 5_000_000 - i,
      // the only matches lie beyond the scan bound
      recordKind:
        i >= OWN_HISTORY_MAX_BATCHES * 500 + 100
          ? ('track-end' as const)
          : ('object-event' as const),
    }))
    const { deps } = filteringOutbox(wall)
    const query = { kinds: ['track-end' as const], limit: 10 }
    const first = await listOwnHistory({ ...deps, ownTargetIds: own }, query)
    expect(first.entries).toEqual([])
    expect(first.truncated).toBe(true)
    if (first.resumeUntil === undefined)
      throw new Error('a truncated page must say where to resume')
    expect(first.resumeUntil).toBeLessThan(5_000_000 - OWN_HISTORY_MAX_BATCHES * 400)
    const second = await listOwnHistory(
      { ...deps, ownTargetIds: own },
      { ...query, until: first.resumeUntil },
    )
    expect(second.entries.length).toBeGreaterThan(0)
    expect(second.entries.every((e) => e.recordKind === 'track-end')).toBe(true)
  })

  it('says nothing to resume from when the page is complete', async () => {
    const { deps } = filteringOutbox(rows)
    const out = await listOwnHistory({ ...deps, ownTargetIds: own }, { limit: 50 })
    expect(out.resumeUntil).toBeUndefined()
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

  it('a person asking for a notifier that is not theirs gets nothing, an admin included', async () => {
    const h = await handlers()
    const u1 = await h['nc.listHistory'](
      { limit: 100, targetId: 'u2-target' },
      { userId: 'u1', isAdmin: false },
    )
    expect(u1.entries).toEqual([])
    const admin = await h['nc.listHistory'](
      { limit: 100, targetId: 'u1-target' },
      { userId: 'admin1', isAdmin: true },
    )
    expect(admin.entries).toEqual([])
    const own = await h['nc.listHistory'](
      { limit: 100, targetId: 'u1-target' },
      { userId: 'u1', isAdmin: false },
    )
    expect(own.entries).toHaveLength(2)
  })

  it('takes one value or a list for a filter, and a list can still only narrow', async () => {
    const h = await handlers()
    const one = await h['nc.listHistory'](
      { limit: 100, targetId: 'u1-target' },
      { userId: 'u1', isAdmin: false },
    )
    const many = await h['nc.listHistory'](
      { limit: 100, targetId: ['u1-target', 'u2-target'] },
      { userId: 'u1', isAdmin: false },
    )
    expect(one.entries).toHaveLength(2)
    expect(many.entries.map((e) => e.targetId)).toEqual(['u1-target', 'u1-target'])
  })

  it("an admin asking for allUsers reads every person's deliveries, newest first", async () => {
    const h = await handlers()
    const all = await h['nc.listHistory'](
      { limit: 100, allUsers: true },
      { userId: 'admin1', isAdmin: true },
    )
    expect(all.entries.map((e) => e.id)).toEqual(['h1', 'h2', 'h3'])
    expect(all.entries.map((e) => e.targetId).sort()).toEqual([
      'u1-target',
      'u1-target',
      'u2-target',
    ])
  })

  it('refuses allUsers from a non-admin by name, never narrowing it to their own', async () => {
    const h = await handlers()
    await expect(
      h['nc.listHistory']({ limit: 100, allUsers: true }, { userId: 'u1', isAdmin: false }),
    ).rejects.toThrow(/forbidden: allUsers requires an administrator/)
  })

  it('pages allUsers stably: two pages of two return every row once, in order', async () => {
    const h = await handlers()
    const admin = { userId: 'admin1', isAdmin: true }
    const first = await h['nc.listHistory']({ limit: 2, allUsers: true }, admin)
    const last = first.entries[first.entries.length - 1]
    if (last === undefined) throw new Error('empty first page')
    const second = await h['nc.listHistory'](
      { limit: 2, allUsers: true, until: last.createdAt, untilId: last.id },
      admin,
    )
    expect([...first.entries, ...second.entries].map((e) => e.id)).toEqual(['h1', 'h2', 'h3'])
  })

  it('allUsers false keeps the ownership rule, for an admin too', async () => {
    const h = await handlers()
    const admin = await h['nc.listHistory'](
      { limit: 100, allUsers: false },
      { userId: 'admin1', isAdmin: true },
    )
    expect(admin.entries).toEqual([])
  })

  it('refuses more rule x camera x status combinations than the store will ask', async () => {
    const h = await handlers()
    const caller = { userId: 'u1', isAdmin: false }
    const ok = {
      ruleId: ['a', 'b', 'c', 'd', 'e'],
      deviceId: [1, 2, 3, 4, 5],
      status: ['sent', 'dead'] as const,
    }
    await expect(
      h['nc.listHistory']({ limit: 10, ...ok, status: [...ok.status] }, caller),
    ).resolves.toBeDefined()
    await expect(
      h['nc.listHistory'](
        {
          limit: 10,
          ruleId: ['a', 'b', 'c', 'd', 'e', 'f'],
          deviceId: [1, 2, 3, 4, 5, 6],
          status: ['pending', 'sent', 'dead'],
        },
        caller,
      ),
    ).rejects.toThrow(/too many filter values/)
  })

  it('bounds a filter list to 1..50 values', () => {
    const input = ncActions['nc.listHistory'].input
    expect(input.safeParse({ limit: 10, ruleId: [] }).success).toBe(false)
    expect(
      input.safeParse({ limit: 10, ruleId: Array.from({ length: 51 }, (_, i) => `r${i}`) }).success,
    ).toBe(false)
    expect(
      input.safeParse({ limit: 10, ruleId: Array.from({ length: 50 }, (_, i) => `r${i}`) }).success,
    ).toBe(true)
    expect(input.safeParse({ limit: 10, ruleId: 'one' }).success).toBe(true)
  })

  it('refuses a missing caller', async () => {
    const h = await handlers()
    await expect(h['nc.listHistory']({ limit: 10 }, undefined)).rejects.toThrow(/forbidden|caller/i)
  })
})
