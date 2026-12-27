/**
 * Reading a history some rows of which its reader is not told of (planning#1662): the answer is what
 * it would be if those rows were not in the store, whatever the limit and however many there are.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcGroupStore } from '../grouped/nc-group-store.js'
import { NC_OUTBOX_RECENT_QUERY_LIMIT, NcOutbox } from '../outbox.js'
import { mayReadDelivery, type OwnedRow, storedOwnedRow } from '../readable-history.js'
import { summariseRuleLastRuns } from '../rule-last-runs.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const NOW = 1_000_000_000

interface Seeded {
  readonly id: string
  readonly at: number
  readonly hers?: boolean
  readonly status?: string
}

const asRoot = (row: OwnedRow) => mayReadDelivery(row, 'root', () => null)

function outboxOf(rows: readonly Seeded[]): NcOutbox {
  const world = makeNcRecords()
  for (const { id, at, hers = false, status = 'sent' } of rows) {
    world.seed('outbox', {
      id,
      deviceId: 7,
      data: {
        ruleId: hers ? 'r-hers' : 'r-house',
        targetId: 'phone',
        deviceId: 7,
        recordKind: 'object-event',
        recordId: `ev-${id}`,
        trackId: 'track',
        status,
        createdAt: at,
        updatedAt: at,
        payload: hers ? { gateOwner: 'anna' } : {},
      },
    })
  }
  return new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: true }),
    now: () => NOW,
  })
}

const many = (count: number, over: Omit<Seeded, 'id'>, name = 'hers'): Seeded[] =>
  Array.from({ length: count }, (_, index) => ({ ...over, id: `${name}-${index}` }))
const withoutHers = (rows: readonly Seeded[]): Seeded[] => rows.filter(({ hers }) => hers !== true)

describe('a page of the history', () => {
  const ids = async (
    rows: readonly Seeded[],
    query: { readonly limit: number; readonly until?: number; readonly ruleId?: string[] },
  ): Promise<readonly string[]> =>
    (await outboxOf(rows).queryHistory(query, asRoot)).map(({ id }) => id)

  it('of one row, up to an exact instant, is the readable row of that very instant', async () => {
    const rows: Seeded[] = [
      { id: 'older', at: 10 },
      { id: 'same-1', at: 20 },
      { id: 'same-2', at: 20 },
      ...many(3, { at: 20, hers: true }),
      { id: 'newer', at: 30 },
    ]
    const query = { limit: 1, until: 20 }
    expect(await ids(rows, query)).toEqual(await ids(withoutHers(rows), query))
    expect(await ids(rows, query)).toEqual(['same-2'])
  })

  it('answers every readable row of one millisecond, however many rows share it', async () => {
    const rows: Seeded[] = [
      { id: 'older', at: 10 },
      { id: 'first', at: 20 },
      ...many(2_500, { at: 20, hers: true }),
      { id: 'last', at: 20 },
    ]
    expect(await ids(rows, { limit: 3 })).toEqual(['last', 'first', 'older'])
  })

  it('is found behind any number of rows, at the smallest limit too', async () => {
    const rows: Seeded[] = [{ id: 'readable', at: 10 }, ...many(3_000, { at: 20, hers: true })]
    expect(await ids(rows, { limit: 1 })).toEqual(['readable'])
  })

  it('of several rules is merged the same way', async () => {
    const rows: Seeded[] = [
      { id: 'a', at: 10 },
      { id: 'b', at: 20 },
      ...many(5, { at: 20, hers: true }),
    ]
    expect(await ids(rows, { limit: 2, ruleId: ['r-hers', 'r-house'] })).toEqual(['b', 'a'])
  })
})

describe('how far a scan reached', () => {
  it('of the last runs, is told by the readable rows alone', async () => {
    const rows: Seeded[] = [
      { id: 'a', at: NOW - 1_000 },
      ...many(2, { at: NOW - 2_000, hers: true }),
      ...many(2, { at: NOW - 2_000, hers: true, status: '??' }, 'unreadable'),
      { id: 'b', at: NOW - 3_000 },
      { id: 'c', at: NOW - 4_000 },
    ]
    const read = async (seeded: readonly Seeded[], limit: number) =>
      summariseRuleLastRuns(await outboxOf(seeded).queryLastRunRows(null, limit, asRoot), {
        now: NOW,
        windowMs: null,
      })
    expect((await read(rows, 2)).horizonMs).toBe(3_000)
    // everything readable was read
    expect((await read(rows, 4)).horizonMs).toBeNull()
    for (const limit of [1, 2, 3, 4]) {
      expect(await read(rows, limit)).toEqual(await read(withoutHers(rows), limit))
    }
  })

  it('of the last runs, does not count a deleted delivery', async () => {
    const rows: Seeded[] = [
      ...many(3, { at: NOW - 1_000, status: 'deleted' }, 'deleted'),
      { id: 'a', at: NOW - 2_000 },
    ]
    const read = await outboxOf(rows).queryLastRunRows(null, 2, asRoot)
    expect(read).toMatchObject({ truncated: false, oldestReadAt: NOW - 2_000 })
  })

  it('of the notifications of a track, is told by the readable rows alone', async () => {
    const rows: Seeded[] = [
      { id: 'old', at: 10 },
      ...many(NC_OUTBOX_RECENT_QUERY_LIMIT, { at: 20, hers: true }),
      { id: 'new', at: 30 },
    ]
    const read = await outboxOf(rows).queryTrackHistory(7, ['track'], asRoot)
    expect(read.entries.map(({ id }) => id)).toEqual(['new', 'old'])
    expect(read).toMatchObject({ truncated: false, oldestScanned: 10 })
  })
})

describe('the waiting deliveries an administrator discards', () => {
  it('are all discarded, and counted by the readable ones', async () => {
    const outbox = outboxOf([
      { id: 'a', at: 10, status: 'pending' },
      ...many(3, { at: 20, hers: true, status: 'pending' }),
    ])
    expect(await outbox.discardPending(undefined, 'discarded', asRoot)).toBe(1)
    expect(await outbox.discardPending(undefined, 'discarded')).toBe(0)
  })
})

describe('the grouped windows', () => {
  it('are paged until the answer is full or there are no more', async () => {
    const world = makeNcRecords()
    const seed = (id: string, openedAt: number, gateOwner?: string): void =>
      world.seed('track-groups', {
        id,
        deviceId: 7,
        data: {
          ruleId: 'r',
          deviceId: 7,
          openedAt,
          lastGrowthAt: openedAt,
          memberTrackIds: [],
          memberCount: 0,
          revision: 1,
          sealed: true,
          ...(gateOwner === undefined ? {} : { gateOwner }),
        },
      })
    for (const at of [1, 2, 3]) seed(`house-${at}`, at)
    for (let index = 0; index < 450; index += 1) seed(`hers-${index}`, 100 + index, 'anna')
    const store = new NcGroupStore({ records: world.records, logger: makeSilentLogger() })
    const list = async (limit: number): Promise<readonly string[]> =>
      (await store.list({ limit }, ({ gateOwner }) => gateOwner === undefined)).map(({ id }) => id)
    expect(await list(2)).toEqual(['house-3', 'house-2'])
    expect(await list(50)).toEqual(['house-3', 'house-2', 'house-1'])
    expect(await store.list({ limit: 1_000 })).toHaveLength(200)
  })
})

describe('mayReadDelivery', () => {
  const by = { ruleId: 'r2', ruleName: 'hers', winnerRowId: 'w', at: 1 }

  it('a row that says one of her rules took its place is hers to read too', () => {
    const replaced = storedOwnedRow({
      ruleId: 'r1',
      payload: { replacedBy: { ...by, gateOwner: 'anna' } },
    })
    expect(mayReadDelivery(replaced, 'root', () => null)).toBe(false)
    expect(mayReadDelivery(replaced, 'anna', () => null)).toBe(true)
    expect(asRoot(storedOwnedRow({ ruleId: 'r1', payload: { replacedBy: by } }))).toBe(true)
  })

  it('reads whose a row is from one that parses as nothing else', () => {
    expect(asRoot(storedOwnedRow({ payload: { gateOwner: 'anna' } }))).toBe(false)
    expect(asRoot(storedOwnedRow({ ruleId: 3, payload: 'x' }))).toBe(true)
  })
})
