/**
 * `nc.listHistory` joins external group posts only for an administrator who asked for every user's
 * rows (`allUsers`): groups are administrator-owned.
 *
 * Disarm: drop `who.all` from the `readGroups` guard in `withBucketPosts` -> the "own history" case
 * fails (the reader is called and the row shows).
 */
import type { GroupPost } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcActionHandlers } from '../nc-actions.js'
import { ncRecordKinds } from '../record-kinds.js'
import { NcRuleAiStore } from '../rule-ai-store.js'
import { NcRuleStore } from '../rule-store.js'
import { NcSummaryStore } from '../summary/summary-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const ADMIN = { userId: 'root', isAdmin: true }

const POST: GroupPost = {
  id: 'g1',
  groupId: 'grp-1',
  groupName: 'Ops',
  senderUserId: 'root',
  body: 'green',
  priority: 3,
  createdAt: 500,
  members: [{ targetId: 'phone-a', status: 'sent' }],
}

function handlersWith(listGroupPosts: () => Promise<readonly GroupPost[]>) {
  const world = makeNcRecords()
  const logger = makeSilentLogger()
  let n = 0
  return makeNcActionHandlers({
    ruleStore: new NcRuleStore({ kind: world.records.kind(ncRecordKinds.rules), logger }),
    ruleAiStore: NcRuleAiStore.of(world.records, logger),
    logger,
    listCallerTargetIds: async () => ['t-own'],
    listGroupPosts,
    listOwnHistory: async () => ({ entries: [], truncated: false }),
    snooze: {
      list: () => [],
      create: () => Promise.reject(new Error('unused')),
      cancel: () => Promise.resolve(),
    },
    summary: {
      store: new NcSummaryStore({
        kind: world.records.kind(ncRecordKinds['summary-rules']),
        logger,
        newId: () => `sum${(n += 1)}`,
      }),
      runNow: async () => ({ produced: 0, window: null }),
    },
  })
}

describe('group posts in nc.listHistory', () => {
  it('an administrator asking for every user sees the post', async () => {
    const reader = vi.fn(async () => [POST])
    const out = await handlersWith(reader)['nc.listHistory']({ limit: 50, allUsers: true }, ADMIN)
    expect(out.entries.map((e) => e.id)).toEqual(['group-post:g1'])
    expect(reader).toHaveBeenCalledTimes(1)
  })

  it('an own-history read shows no group post and never asks for them, admin or not', async () => {
    const reader = vi.fn(async () => [POST])
    const handlers = handlersWith(reader)
    for (const caller of [ADMIN, { userId: 'u1', isAdmin: false }]) {
      const out = await handlers['nc.listHistory']({ limit: 50, allUsers: false }, caller)
      expect(out.entries).toEqual([])
    }
    expect(reader).not.toHaveBeenCalled()
  })
})
