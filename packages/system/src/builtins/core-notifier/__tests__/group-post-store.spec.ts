/**
 * The group post history read is bounded: when the bound cuts it, the log says what was cut.
 *
 * Disarm: drop the `warn` in `GroupPostStore.read` -> the "says what was cut" case fails.
 */
import { type IScopedLogger, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { groupPostRecordKinds } from '../group-post-records.js'
import { GROUP_POST_SCAN_MAX, GroupPostStore } from '../group-post-store.js'

function spy() {
  const warn = vi.fn()
  const log: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn,
    error: () => undefined,
    child: () => log,
    withTags: () => log,
  }
  return { log, warn }
}

async function storeWith(count: number) {
  const { log, warn } = spy()
  const memory = makeInMemoryRecords('core-notifier', { now: () => 1_000 })
  await memory.records.declare(groupPostRecordKinds)
  const store = GroupPostStore.of(memory.records, log)
  for (let i = 0; i < count; i++) {
    await store.put({
      id: `p${String(i).padStart(5, '0')}`,
      groupId: 'ops',
      groupName: 'Ops',
      senderUserId: 'root',
      body: 'x',
      priority: 3,
      createdAt: 10_000 + i,
      members: [],
    })
  }
  return { store, warn }
}

describe('GroupPostStore.read bound', () => {
  it('says what was cut when the scan stops at its bound', async () => {
    const { store, warn } = await storeWith(GROUP_POST_SCAN_MAX + 300)
    expect(await store.read({ groupId: 'nobody', limit: 10 })).toEqual([])
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('scan hit its bound'),
      expect.objectContaining({ meta: expect.objectContaining({ scanned: GROUP_POST_SCAN_MAX }) }),
    )
  })

  it('stays quiet when the whole history was read', async () => {
    const { store, warn } = await storeWith(5)
    expect(await store.read({ limit: 10 })).toHaveLength(5)
    expect(warn).not.toHaveBeenCalled()
  })
})
