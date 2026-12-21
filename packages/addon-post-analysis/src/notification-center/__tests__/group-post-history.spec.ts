/**
 * An external group post is a History row: mapped, filtered like the rest and merged by time.
 *
 * Disarm: skip `matches` in `mergeGroupPage` -> the filter case returns the post; drop the sort
 * -> the order case fails.
 */
import type { GroupPost, NcHistoryEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { groupPostToHistory, mergeGroupPage } from '../group-post-history.js'
import type { OwnHistoryQuery } from '../own-history.js'

const post = (id: string, createdAt: number, over: Partial<GroupPost> = {}): GroupPost => ({
  id,
  groupId: 'fam',
  groupName: 'Family',
  senderUserId: 'bob',
  body: 'hello',
  priority: 3,
  createdAt,
  members: [{ targetId: 'phone-a', status: 'sent' }],
  ...over,
})

const outbox = (id: string, createdAt: number): NcHistoryEntry => ({
  ...groupPostToHistory(post('x', createdAt)),
  id,
  ruleId: 'rule-1',
  deviceId: 7,
  groupPost: undefined,
})

const base: OwnHistoryQuery = { limit: 10 }
const merge = (entries: NcHistoryEntry[], posts: GroupPost[], query: OwnHistoryQuery = base) =>
  mergeGroupPage({ entries, truncated: false }, posts, query).entries

describe('group posts in the history', () => {
  it('maps a post: group as rule, no camera, members kept', () => {
    const row = groupPostToHistory(post('p1', 100, { title: 'T' }))
    expect(row).toMatchObject({
      id: 'group-post:p1',
      ruleName: 'Family',
      targetId: 'fam',
      deviceId: 0,
      status: 'sent',
      title: 'T',
      body: 'hello',
      groupPost: { groupId: 'fam', priority: 3, members: [{ targetId: 'phone-a', status: 'sent' }] },
    })
  })

  it('reads dead only when every member failed', () => {
    const failed = [{ targetId: 'a', status: 'failed' as const, detail: 'no-phone' }]
    expect(groupPostToHistory(post('p', 1, { members: failed }))).toMatchObject({
      status: 'dead',
      error: 'no-phone',
    })
    const mixed = [...failed, { targetId: 'b', status: 'sent' as const }]
    expect(groupPostToHistory(post('p', 1, { members: mixed })).status).toBe('sent')
  })

  it('merges newest first and cuts at the limit', () => {
    const merged = merge([outbox('o1', 300), outbox('o2', 100)], [post('p', 200)], { limit: 2 })
    expect(merged.map((r) => r.id)).toEqual(['o1', 'group-post:p'])
  })

  it('honours the filters and the cursor of the page it joins', () => {
    const posts = [post('p', 200)]
    expect(merge([], posts, { ...base, ruleIds: ['rule-1'] })).toEqual([])
    expect(merge([], posts, { ...base, deviceIds: [7] })).toEqual([])
    expect(merge([], posts, { ...base, since: 201 })).toEqual([])
    expect(merge([], posts, { ...base, until: 199 })).toEqual([])
    expect(merge([], posts, { ...base, targetIds: ['other'] })).toEqual([])
    expect(merge([], posts, { ...base, until: 200, untilId: 'group-post:p' })).toEqual([])
    expect(merge([], posts, base)).toHaveLength(1)
  })
})

describe('a truncated page and the posts', () => {
  const trunc = (entries: NcHistoryEntry[], resumeUntil: number) => ({
    entries,
    truncated: true,
    resumeUntil,
  })

  it('a post older than the resume point is left to the next page', () => {
    const page = mergeGroupPage(trunc([outbox('o1', 300)], 200), [post('old', 150)], base)
    expect(page.entries.map((r) => r.id)).toEqual(['o1'])
    expect(page.resumeUntil).toBe(200)
  })

  it('a post between the rows and the resume point is served', () => {
    const page = mergeGroupPage(trunc([outbox('o1', 300)], 200), [post('mid', 250)], base)
    expect(page.entries.map((r) => r.id)).toEqual(['o1', 'group-post:mid'])
  })

  it('rows cut by the limit pull the resume point up, so a follower cannot skip a post', () => {
    const page = mergeGroupPage(
      trunc([outbox('o1', 300), outbox('o2', 260)], 200),
      [post('p', 280)],
      { limit: 2 },
    )
    expect(page.entries.map((r) => r.id)).toEqual(['o1', 'group-post:p'])
    expect(page.truncated).toBe(true)
    expect(page.resumeUntil).toBe(280)
  })

  it('an untruncated page keeps no resume point', () => {
    const page = mergeGroupPage({ entries: [outbox('o1', 300)], truncated: false }, [post('p', 100)], base)
    expect(page.truncated).toBe(false)
    expect(page.resumeUntil).toBeUndefined()
  })
})
