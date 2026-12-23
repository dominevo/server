/**
 * The inbox is read through the index that names the person, the filter and the fire time, in the
 * statements the records engine PREPARES against real SQLite (D447): a hot read on a busy hub is not
 * spent scanning other people's rows or sorting.
 *
 * Disarm: drop the `user_group_unread_created` index from the kind -> the groupId+unread page walks
 * a shorter index and sorts, or the planner test refuses it; make the planner ignore `unread` ->
 * the unread page and the unread count walk `user_created`.
 */
import { createRecordsAccess } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../../../system/src/builtins/sqlite-storage/__tests__/support/records-world.js'
import { NcPersonInbox } from '../inbox/person-inbox.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'

async function rig() {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'pipeline-analytics',
    transport: world.transportFor('pipeline-analytics'),
    secrets: null,
  })
  await records.declare(ncDurableRecordKinds)
  const inbox = new NcPersonInbox({
    records,
    logger: makeSilentLogger(),
    now: () => 10_000,
    idKey: async () => 'k',
  })
  for (let i = 0; i < 60; i += 1) {
    await inbox.record({
      userId: i % 3 === 0 ? 'other' : 'u1',
      dedup: `r:${i}`,
      createdAt: 1_000 + i,
      title: 'T',
      body: 'B',
      kind: 'object-event',
      media: i % 2 === 0 ? [{ kind: 'still', ref: `artifact:${i}` }] : [],
      source: `r:${i}:t`,
      ...(i % 4 === 0 ? { groupId: 'g1', groupName: 'G' } : {}),
      ...(i % 5 === 0 ? { critical: true } : {}),
      ...(i % 7 === 0 ? { asRead: true } : {}),
    })
  }
  return { world, inbox }
}

type Rig = Awaited<ReturnType<typeof rig>>

/** Every SELECT the engine prepared while `run` ran, explained. */
async function planOf(r: Rig, run: () => Promise<unknown>): Promise<string> {
  const files = [r.world.settings.db, r.world.events.db]
  const real = files.map((db) => db.prepare.bind(db))
  const prepared: { sql: string; db: number }[] = []
  const spies = files.map((db, n) =>
    vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      prepared.push({ sql, db: n })
      return real[n]!(sql)
    }),
  )
  try {
    await run()
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
  const selects = prepared.filter((p) => /^\s*SELECT/.test(p.sql) && /FROM records\b/.test(p.sql))
  if (selects.length === 0) throw new Error('no records SELECT was prepared')
  return selects
    .map((select) => {
      const params = Array.from({ length: (select.sql.match(/\?/g) ?? []).length }, () => 'u1')
      return real[select.db]!(`EXPLAIN QUERY PLAN ${select.sql}`)
        .all(...params)
        .map((row) =>
          typeof row === 'object' && row !== null && 'detail' in row ? String(row.detail) : '',
        )
        .join(' | ')
    })
    .join(' || ')
}

describe('the inbox walks its indexes (EXPLAIN on the prepared statement)', () => {
  it('the first page walks the person + fire-time index', async () => {
    const r = await rig()
    const plan = await planOf(r, () => r.inbox.page('u1', { limit: 10 }))
    expect(plan).toMatch(/USING (COVERING )?INDEX \S*user_created/)
    expect(plan).not.toContain('TEMP B-TREE')
  })

  it('a group page walks the person + group + fire-time index', async () => {
    const r = await rig()
    const plan = await planOf(r, () => r.inbox.page('u1', { limit: 10, groupId: 'g1' }))
    expect(plan).toMatch(/USING (COVERING )?INDEX \S*user_group_created/)
    expect(plan).not.toContain('TEMP B-TREE')
  })

  it('an unread page walks the person + unread + fire-time index', async () => {
    const r = await rig()
    const plan = await planOf(r, () => r.inbox.page('u1', { limit: 10, unread: true }))
    expect(plan).toMatch(/USING (COVERING )?INDEX \S*user_unread_created/)
    expect(plan).not.toContain('TEMP B-TREE')
  })

  it('a group + unread page walks the combined index', async () => {
    const r = await rig()
    const plan = await planOf(r, () =>
      r.inbox.page('u1', { limit: 10, groupId: 'g1', unread: true }),
    )
    expect(plan).toMatch(/USING (COVERING )?INDEX \S*user_group_unread_created/)
    expect(plan).not.toContain('TEMP B-TREE')
  })

  it('the unread count walks the person + unread index', async () => {
    const r = await rig()
    const plan = await planOf(r, () => r.inbox.unread('u1', ['g1']))
    expect(plan).toMatch(/USING (COVERING )?INDEX \S*user_(group_)?unread_created/)
    expect(plan).not.toContain('SCAN records')
  })

  it('the pages agree with the in-memory engine on real SQLite (no hole, no repeat, ties)', async () => {
    const r = await rig()
    const seen: string[] = []
    let cursor: string | undefined
    for (let guard = 0; guard < 40; guard += 1) {
      const page = await r.inbox.page('u1', { limit: 7, unread: true, cursor })
      seen.push(...page.rows.map((row) => row.dedup))
      cursor = page.nextCursor
      if (cursor === undefined) break
    }
    const whole = (await r.inbox.page('u1', { limit: 100, unread: true })).rows.map((x) => x.dedup)
    expect(seen).toEqual(whole)
    expect(new Set(seen).size).toBe(seen.length)
    const counted = await r.inbox.unread('u1', [])
    expect(counted.total).toBe(whole.length)
  })
})

describe('the track texts are two keyed reads, whatever the number of tracks (EXPLAIN)', () => {
  it('walks the primary key, never a scan, and prepares the same two statements for 1 or 150 tracks', async () => {
    const r = await rig()
    await r.inbox.record({
      userId: 'u1',
      dedup: 'tracked',
      createdAt: 5_000,
      title: 'T',
      body: 'B',
      kind: 'object-event',
      media: [],
      source: 'tracked:t',
      deviceId: 104,
      trackId: 't0',
    })
    const planFor = async (count: number): Promise<string> =>
      planOf(r, () =>
        r.inbox.trackTexts(
          'u1',
          104,
          Array.from({ length: count }, (_, i) => `t${i}`),
        ),
      )
    const few = await planFor(1)
    const many = await planFor(150)
    for (const plan of [few, many]) {
      expect(plan).not.toContain('SCAN records')
      expect(plan).not.toContain('TEMP B-TREE')
    }
    expect(few.split(' || ')).toHaveLength(2)
    expect(many.split(' || ')).toHaveLength(2)
  })
})
