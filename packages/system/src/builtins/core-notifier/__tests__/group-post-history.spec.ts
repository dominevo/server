/**
 * A group's post history is read through an index that names the group (planning#1259 S2.6, D447):
 * an owner's history on a busy hub is not spent scanning other groups' rows.
 *
 * Disarm: read without the group index -> the busy-hub case returns nothing and the plan case has
 * no group index to walk.
 */
import { type GroupPost, createRecordsAccess } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { groupPostRecordKinds } from '../group-post-records.js'
import { GroupPostStore } from '../group-post-store.js'

function post(id: string, groupId: string, createdAt: number): GroupPost {
  return {
    id,
    groupId,
    groupName: groupId,
    senderUserId: 'u',
    body: id,
    priority: 3,
    createdAt,
    members: [],
  }
}

async function rig() {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'core-notifier',
    transport: world.transportFor('core-notifier'),
    secrets: null,
  })
  await records.declare(groupPostRecordKinds)
  return { world, store: GroupPostStore.of(records) }
}

describe('the history of a group on a busy hub', () => {
  it("finds an owner's old post under thousands of newer posts of other groups", async () => {
    const { store } = await rig()
    await store.put(post('mine-1', 'g-mine', 1_000))
    await store.put(post('mine-2', 'g-mine', 1_001))
    for (let i = 0; i < 2_500; i += 1) await store.put(post(`o-${i}`, 'g-other', 2_000 + i))
    const read = await store.read({ groupIds: new Set(['g-mine']), limit: 10 })
    expect(read.map((p) => p.id)).toEqual(['mine-2', 'mine-1'])
  })

  it("merges the owner's groups newest first, honours the window and the limit", async () => {
    const { store } = await rig()
    await store.put(post('a1', 'g-a', 10))
    await store.put(post('b1', 'g-b', 20))
    await store.put(post('a2', 'g-a', 30))
    await store.put(post('c1', 'g-c', 40))
    const groups = new Set(['g-a', 'g-b'])
    expect((await store.read({ groupIds: groups, limit: 10 })).map((p) => p.id)).toEqual([
      'a2',
      'b1',
      'a1',
    ])
    expect((await store.read({ groupIds: groups, limit: 2 })).map((p) => p.id)).toEqual([
      'a2',
      'b1',
    ])
    expect(
      (await store.read({ groupIds: groups, since: 15, until: 25, limit: 10 })).map((p) => p.id),
    ).toEqual(['b1'])
    expect((await store.read({ groupId: 'g-a', limit: 10 })).map((p) => p.id)).toEqual(['a2', 'a1'])
  })

  it('walks the group index, with no temp b-tree, in the statement the engine prepares (EXPLAIN)', async () => {
    const { world, store } = await rig()
    for (let i = 0; i < 20; i += 1) await store.put(post(`p${i}`, i % 2 === 0 ? 'g-a' : 'g-b', i))
    const files = [world.settings.db, world.events.db]
    const real = files.map((db) => db.prepare.bind(db))
    const prepared: { sql: string; db: number }[] = []
    const spies = files.map((db, n) =>
      vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
        prepared.push({ sql, db: n })
        return real[n]!(sql)
      }),
    )
    await store.read({ groupIds: new Set(['g-a']), limit: 5 })
    for (const spy of spies) spy.mockRestore()
    const select = prepared.find((p) => /^\s*SELECT/.test(p.sql) && /FROM records\b/.test(p.sql))
    if (select === undefined)
      throw new Error(`no records SELECT was prepared: ${prepared.map((p) => p.sql).join(' | ')}`)
    const params = Array.from({ length: (select.sql.match(/\?/g) ?? []).length }, () => 'g-a')
    const plan = real[select.db]!(`EXPLAIN QUERY PLAN ${select.sql}`)
      .all(...params)
      .map((row) =>
        typeof row === 'object' && row !== null && 'detail' in row ? String(row.detail) : '',
      )
      .join(' | ')
    expect(plan).toMatch(/USING (COVERING )?INDEX \S*by_group/)
    expect(plan).not.toContain('TEMP B-TREE')
  })
})
