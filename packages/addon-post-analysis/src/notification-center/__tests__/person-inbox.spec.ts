import { describe, expect, it } from 'vitest'
import { NcPersonInbox, type InboxDelivery } from '../inbox/person-inbox.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { makeNcRecords, withNcFaults } from './support/nc-test-deps.js'

const logger = makeSilentLogger()

function makeInbox(now = () => 1_000_000) {
  const world = makeNcRecords()
  const inbox = new NcPersonInbox({
    records: world.records,
    logger,
    now,
    idKey: async () => 'test-key',
  })
  return { world, inbox }
}

function delivery(over: Partial<InboxDelivery> & { dedup: string }): InboxDelivery {
  return {
    userId: 'u1',
    createdAt: 1000,
    title: 'Person',
    body: 'Front door',
    kind: 'object-event',
    media: [],
    source: `${over.dedup}:t1`,
    ...over,
  }
}

async function ids(inbox: NcPersonInbox, userId: string, input = {}) {
  const page = await inbox.page(userId, { limit: 50, ...input })
  return page.rows.map((r) => r.createdAt + ':' + r.dedup)
}

describe('NcPersonInbox write', () => {
  it('two deliveries of one notification (two devices) are ONE row with both sources', async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'r:a', source: 'r:a:phone' }))
    await inbox.record(delivery({ dedup: 'r:a', source: 'r:a:watch' }))
    const page = await inbox.page('u1', { limit: 10 })
    expect(page.rows).toHaveLength(1)
    expect(page.rows[0]?.sources).toEqual(['r:a:phone', 'r:a:watch'])
  })

  it('a group row beats a direct one, and the union of media is kept', async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'r:a', media: [{ kind: 'still', ref: 'artifact:1' }] }))
    await inbox.record(
      delivery({
        dedup: 'r:a',
        groupId: 'g1',
        groupName: 'Family',
        media: [{ kind: 'gif', ref: 'artifact:2' }],
      }),
    )
    const [row] = (await inbox.page('u1', { limit: 10 })).rows
    expect(row?.groupId).toBe('g1')
    expect(row?.media.map((m) => m.ref)).toEqual(['artifact:1', 'artifact:2'])
    expect(row?.hasMedia).toBe(true)
  })

  it('read state survives a second delivery', async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'r:a' }))
    const [row] = (await inbox.page('u1', { limit: 10 })).rows
    await inbox.markRead('u1', [row!.id], true)
    await inbox.record(delivery({ dedup: 'r:a', source: 'r:a:other', critical: true }))
    const [after] = (await inbox.page('u1', { limit: 10 })).rows
    expect(after?.unread).toBe(false)
    expect(after?.critical).toBe(true)
  })

  it('a deleted row is never written again (tombstone)', async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'r:a' }))
    const [row] = (await inbox.page('u1', { limit: 10 })).rows
    expect(await inbox.remove('u1', [row!.id])).toEqual({ deleted: 1, notFound: [] })
    await inbox.record(delivery({ dedup: 'r:a', source: 'r:a:again' }))
    expect((await inbox.page('u1', { limit: 10 })).rows).toHaveLength(0)
  })

  it('a backfilled row is read, a live one unread', async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'old', asRead: true }))
    await inbox.record(delivery({ dedup: 'new', createdAt: 2000 }))
    expect((await inbox.unread('u1', [])).total).toBe(1)
  })
})

describe('NcPersonInbox ids belong to the caller', () => {
  it("another person's id is not found, never read or deleted", async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'r:a', userId: 'u1' }))
    const [row] = (await inbox.page('u1', { limit: 10 })).rows
    expect(await inbox.markRead('u2', [row!.id], true)).toEqual({
      updated: 0,
      notFound: [row!.id],
    })
    expect(await inbox.remove('u2', [row!.id])).toEqual({ deleted: 0, notFound: [row!.id] })
    expect(await inbox.get('u2', row!.id)).toBeNull()
    expect((await inbox.page('u1', { limit: 10 })).rows).toHaveLength(1)
    expect((await inbox.page('u1', { limit: 10 })).rows[0]?.unread).toBe(true)
  })
})

describe('NcPersonInbox paging', () => {
  async function seeded() {
    const { inbox, world } = makeInbox()
    // 23 rows, many in the same millisecond, mixed flags.
    for (let i = 0; i < 23; i += 1) {
      await inbox.record(
        delivery({
          dedup: `r:${i}`,
          createdAt: 1000 + Math.floor(i / 4),
          groupId: i % 3 === 0 ? 'g1' : undefined,
          groupName: 'G',
          critical: i % 5 === 0,
          media: i % 2 === 0 ? [{ kind: 'still', ref: `artifact:${i}` }] : [],
          title: i % 7 === 0 ? 'Café' : 'Other',
          asRead: i % 4 === 0,
        }),
      )
    }
    return { inbox, world }
  }

  const FILTERS: readonly Record<string, unknown>[] = [
    {},
    { groupId: 'g1' },
    { unread: true },
    { critical: true },
    { withMedia: true },
    { groupId: 'g1', unread: true },
    { critical: true, unread: true, withMedia: true },
    { search: 'CAFE' },
    { search: 'cafe', unread: true },
    { since: 1001, until: 1004 },
    { groupId: 'g1', since: 1002 },
  ]

  for (const order of ['newest', 'oldest'] as const) {
    for (const filter of FILTERS) {
      it(`${order} ${JSON.stringify(filter)}: no hole, no repeat, same as one big page`, async () => {
        const { inbox } = await seeded()
        const whole = await ids(inbox, 'u1', { ...filter, order, limit: 100 })
        const seen: string[] = []
        let cursor: string | undefined
        for (let guard = 0; guard < 50; guard += 1) {
          const page = await inbox.page('u1', { ...filter, order, limit: 3, cursor })
          seen.push(...page.rows.map((r) => r.createdAt + ':' + r.dedup))
          cursor = page.nextCursor
          if (cursor === undefined) break
        }
        expect(seen).toEqual(whole)
        expect(new Set(seen).size).toBe(seen.length)
      })
    }
  }

  it('unread counts equal the unread list, in total and per group', async () => {
    const { inbox } = await seeded()
    const list = await inbox.page('u1', { unread: true, limit: 100 })
    const counts = await inbox.unread('u1', ['g1', 'g2'])
    expect(counts.total).toBe(list.rows.length)
    const g1 = await inbox.page('u1', { unread: true, groupId: 'g1', limit: 100 })
    expect(counts.groups).toEqual([
      { groupId: 'g1', unread: g1.rows.length },
      { groupId: 'g2', unread: 0 },
    ])
  })

  it('a cursor issued for other filters or another order is refused by name', async () => {
    const { inbox } = await seeded()
    const page = await inbox.page('u1', { limit: 2 })
    await expect(
      inbox.page('u1', { limit: 2, cursor: page.nextCursor, unread: true }),
    ).rejects.toThrow(/cursor/)
    await expect(
      inbox.page('u1', { limit: 2, cursor: page.nextCursor, order: 'oldest' }),
    ).rejects.toThrow(/cursor/)
  })

  it('a cursor of another FORMAT (an older release, or no cursor at all) lists from the top', async () => {
    const { inbox } = await seeded()
    const top = await inbox.page('u1', { limit: 2 })
    const oldFormat = Buffer.from(JSON.stringify([1_700_000_000_000, 'digest'])).toString(
      'base64url',
    )
    for (const cursor of [oldFormat, 'garbage']) {
      const page = await inbox.page('u1', { limit: 2, cursor })
      expect(page.rows.map((r) => r.id)).toEqual(top.rows.map((r) => r.id))
    }
  })

  it('a scan that finds nothing but has more to read answers an empty page WITH a cursor, and the search resumes', async () => {
    const world = makeNcRecords()
    const inbox = new NcPersonInbox({
      records: world.records,
      logger,
      now: () => 1_000_000,
      idKey: async () => 'test-key',
      scan: { page: 2, bound: 4 },
    })
    // Nine newer rows the search does not match (the index cannot serve it), then the one it does.
    for (let i = 0; i < 9; i += 1) {
      await inbox.record(delivery({ dedup: `n${i}`, createdAt: 2000 + i }))
    }
    await inbox.record(delivery({ dedup: 'target', createdAt: 1000, title: 'Zebra' }))
    const found: string[] = []
    let cursor: string | undefined
    let pages = 0
    for (;;) {
      const page = await inbox.page('u1', { limit: 5, search: 'zebra', cursor })
      pages += 1
      found.push(...page.rows.map((r) => r.dedup))
      cursor = page.nextCursor
      if (cursor === undefined || pages > 20) break
    }
    expect(found).toEqual(['target'])
    expect(pages).toBeGreaterThan(1)
  })

  it('a failed read THROWS: unread that could not be counted is never 0', async () => {
    const { inbox, world } = makeInbox()
    await inbox.record(delivery({ dedup: 'r:a' }))
    const failing = new NcPersonInbox({
      records: {
        ...world.records,
        kind: () => {
          throw new Error('store down')
        },
      },
      logger,
      now: () => 1,
      idKey: async () => 'k',
    })
    await expect(failing.unread('u1', [])).rejects.toThrow('store down')
    await expect(failing.page('u1', { limit: 5 })).rejects.toThrow('store down')
  })
})

describe('NcPersonInbox delivery references', () => {
  const REF_A = 'dlv_aaaaaaaaaaaaaaaa'
  const REF_B = 'dlv_bbbbbbbbbbbbbbbb'

  it('every device reference resolves to the one merged row, for its person only', async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'n1', refs: [REF_A] }))
    await inbox.record(delivery({ dedup: 'n1', refs: [REF_B], source: 'n1:t2' }))
    const row = await inbox.getByDedup('u1', 'n1')
    expect(await inbox.rowIdOfRef('u1', REF_A)).toBe(row?.id)
    expect(await inbox.rowIdOfRef('u1', REF_B)).toBe(row?.id)
    expect(await inbox.rowIdOfRef('u2', REF_A)).toBeUndefined()
  })

  it('a delete removes its references, and the retention horizon removes the rest', async () => {
    const day = 86_400_000
    const now = 100 * day
    const { inbox, world } = makeInbox(() => now)
    await inbox.record(delivery({ dedup: 'del', refs: [REF_A], createdAt: now }))
    await inbox.record(delivery({ dedup: 'old', refs: [REF_B], createdAt: now - 40 * day }))
    const del = await inbox.getByDedup('u1', 'del')
    if (del === null) throw new Error('row')
    await inbox.remove('u1', [del.id])
    expect(await inbox.rowIdOfRef('u1', REF_A)).toBeUndefined()
    await inbox.prune()
    expect(await inbox.rowIdOfRef('u1', REF_B)).toBeUndefined()
    expect(
      await world.records
        .kind(ncDurableRecordKinds['inbox-refs'])
        .count({ where: { userId: 'u1' } }),
    ).toBe(0)
  })
})

describe('NcPersonInbox references are written only when missing', () => {
  const REF = 'dlv_cccccccccccccccc'

  function counting() {
    const base = makeNcRecords()
    const writes: string[] = []
    const world = withNcFaults(base, {
      aroundWrite: async (kind, id) => {
        if (kind.includes('inbox-refs')) writes.push(id ?? '*')
      },
    })
    const inbox = new NcPersonInbox({
      records: world.records,
      logger,
      now: () => 1_000_000,
      idKey: async () => 'test-key',
    })
    return { inbox, writes, base }
  }

  it('a second identical record() writes no reference', async () => {
    const { inbox, writes } = counting()
    await inbox.record(delivery({ dedup: 'n1', refs: [REF] }))
    expect(writes).toHaveLength(1)
    await inbox.record(delivery({ dedup: 'n1', refs: [REF] }))
    expect(writes).toHaveLength(1)
  })

  it('a reference record that was lost is written back', async () => {
    const { inbox, writes, base } = counting()
    await inbox.record(delivery({ dedup: 'n1', refs: [REF] }))
    await base.records
      .kind(ncDurableRecordKinds['inbox-refs'])
      .deleteWhere({ where: { userId: 'u1' } })
    expect(await inbox.rowIdOfRef('u1', REF)).toBeUndefined()
    await inbox.record(delivery({ dedup: 'n1', refs: [REF] }))
    expect(writes).toHaveLength(2)
    expect(await inbox.rowIdOfRef('u1', REF)).toBeDefined()
  })
})

describe('NcPersonInbox mark and prune', () => {
  it('an EMPTY list of known users removes nobody', async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'keep' }))
    await inbox.prune({ knownUsers: new Set() })
    expect(await ids(inbox, 'u1')).toHaveLength(1)
  })

  it('markAll and markGroup only touch the caller, and read:false undoes one row', async () => {
    const { inbox } = makeInbox()
    await inbox.record(delivery({ dedup: 'a', groupId: 'g1', groupName: 'G' }))
    await inbox.record(delivery({ dedup: 'b' }))
    await inbox.record(delivery({ dedup: 'c', userId: 'u2' }))
    expect((await inbox.markGroupRead('u1', 'g1')).updated).toBe(1)
    expect((await inbox.unread('u1', ['g1'])).total).toBe(1)
    expect((await inbox.markAllRead('u1')).updated).toBe(1)
    expect((await inbox.unread('u1', [])).total).toBe(0)
    expect((await inbox.unread('u2', [])).total).toBe(1)
    const [row] = (await inbox.page('u1', { limit: 1 })).rows
    await inbox.markRead('u1', [row!.id], false)
    expect((await inbox.unread('u1', [])).total).toBe(1)
  })

  it('prune drops rows past 35 days and the oldest past the per-person cap, and a removed user', async () => {
    const day = 86_400_000
    const now = 100 * day
    const { inbox } = makeInbox(() => now)
    await inbox.record(delivery({ dedup: 'old', createdAt: now - 40 * day }))
    for (let i = 0; i < 5; i += 1)
      await inbox.record(delivery({ dedup: `n${i}`, createdAt: now - i }))
    await inbox.record(delivery({ dedup: 'x', userId: 'gone', createdAt: now }))
    await inbox.prune({ keepPerPerson: 3, knownUsers: new Set(['u1']) })
    expect(await ids(inbox, 'u1')).toEqual([`${now - 0}:n0`, `${now - 1}:n1`, `${now - 2}:n2`])
    expect(await ids(inbox, 'gone')).toEqual([])
  })
})

describe('NcPersonInbox track texts', () => {
  const tracked = (over: Partial<InboxDelivery> & { dedup: string }) =>
    delivery({ deviceId: 104, trackId: 't1', ...over })

  it('several rows of one track answer the newest; a track without a row is absent', async () => {
    const { inbox } = makeInbox()
    await inbox.record(tracked({ dedup: 'a', createdAt: 100, title: 'old' }))
    await inbox.record(tracked({ dedup: 'b', createdAt: 300, title: 'new' }))
    await inbox.record(tracked({ dedup: 'c', createdAt: 200, title: 'mid' }))
    await inbox.record(tracked({ dedup: 'd', trackId: 't2', createdAt: 50, title: 'other' }))
    const found = await inbox.trackTexts('u1', 104, ['t1', 't2', 't-none'])
    expect(found.map((row) => [row.trackId, row.title]).sort()).toEqual([
      ['t1', 'new'],
      ['t2', 'other'],
    ])
  })

  it("another person's track and another camera's track are absent", async () => {
    const { inbox } = makeInbox()
    await inbox.record(tracked({ dedup: 'a', userId: 'u2' }))
    await inbox.record(tracked({ dedup: 'b', trackId: 't9', deviceId: 105 }))
    expect(await inbox.trackTexts('u1', 104, ['t1', 't9'])).toEqual([])
    expect(await inbox.trackTexts('u2', 104, ['t1'])).toHaveLength(1)
  })

  it('a deleted row gives no text, and deleting an older row keeps the newest', async () => {
    const { inbox } = makeInbox()
    await inbox.record(tracked({ dedup: 'a', createdAt: 100 }))
    await inbox.record(tracked({ dedup: 'b', createdAt: 300 }))
    const older = await inbox.getByDedup('u1', 'a')
    const newer = await inbox.getByDedup('u1', 'b')
    if (older === null || newer === null) throw new Error('rows')
    await inbox.remove('u1', [older.id])
    expect((await inbox.trackTexts('u1', 104, ['t1'])).map((row) => row.id)).toEqual([newer.id])
    await inbox.remove('u1', [newer.id])
    expect(await inbox.trackTexts('u1', 104, ['t1'])).toEqual([])
  })

  it('deleting the newest row of a track leaves no text: an older row is not promoted', async () => {
    const { inbox } = makeInbox()
    await inbox.record(tracked({ dedup: 'a', createdAt: 100, title: 'older' }))
    await inbox.record(tracked({ dedup: 'b', createdAt: 300, title: 'newer' }))
    const newer = await inbox.getByDedup('u1', 'b')
    if (newer === null) throw new Error('row')
    await inbox.remove('u1', [newer.id])
    expect(await inbox.getByDedup('u1', 'a')).not.toBeNull()
    expect(await inbox.trackTexts('u1', 104, ['t1'])).toEqual([])
  })

  it('the pointer of a row written before it existed is healed by the next record', async () => {
    const { inbox, world } = makeInbox()
    await inbox.record(tracked({ dedup: 'a' }))
    await world.records
      .kind(ncDurableRecordKinds['inbox-refs'])
      .deleteWhere({ where: { userId: 'u1' } })
    expect(await inbox.trackTexts('u1', 104, ['t1'])).toEqual([])
    await inbox.record(tracked({ dedup: 'a', source: 'a:t2' }))
    expect(await inbox.trackTexts('u1', 104, ['t1'])).toHaveLength(1)
  })

  it('the retention horizon removes the pointer with its row', async () => {
    const day = 86_400_000
    const now = 100 * day
    const { inbox } = makeInbox(() => now)
    await inbox.record(tracked({ dedup: 'old', createdAt: now - 40 * day }))
    await inbox.prune()
    expect(await inbox.trackTexts('u1', 104, ['t1'])).toEqual([])
  })

  it('a failed read THROWS, never an empty answer', async () => {
    const { world } = makeInbox()
    const failing = new NcPersonInbox({
      records: {
        ...world.records,
        kind: () => {
          throw new Error('store down')
        },
      },
      logger,
      now: () => 1,
      idKey: async () => 'k',
    })
    await expect(failing.trackTexts('u1', 104, ['t1'])).rejects.toThrow('store down')
  })
})
