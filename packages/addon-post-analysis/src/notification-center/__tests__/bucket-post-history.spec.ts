/**
 * An external bucket post is a History row: mapped, filtered like the rest and merged by time.
 *
 * Disarm: skip `matches` in `mergeBucketPosts` -> the filter case returns the post; drop the sort
 * -> the order case fails.
 */
import type { BucketPostView, NcHistoryEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { bucketPostToHistory, mergeBucketPosts } from '../bucket-post-history.js'

const post = (
  id: string,
  createdAt: number,
  over: Partial<BucketPostView> = {},
): BucketPostView => ({
  id,
  bucketId: 'fam',
  bucketName: 'Family',
  senderUserId: 'bob',
  body: 'hello',
  priority: 3,
  createdAt,
  mine: { userId: 'alice', status: 'sent' },
  recipients: [],
  ...over,
})

const outbox = (id: string, createdAt: number): NcHistoryEntry => ({
  ...bucketPostToHistory(post('x', createdAt)),
  id,
  ruleId: 'rule-1',
  deviceId: 7,
  bucketPost: undefined,
})

const base = { limit: 10 }

describe('bucket posts in the history', () => {
  it('maps a post: bucket as rule, no camera, outcome kept', () => {
    const row = bucketPostToHistory(post('p1', 100, { title: 'T' }))
    expect(row).toMatchObject({
      id: 'bucket-post:p1',
      ruleName: 'Family',
      deviceId: 0,
      status: 'sent',
      title: 'T',
      body: 'hello',
      bucketPost: { bucketId: 'fam', priority: 3, mine: { status: 'sent' } },
    })
  })

  it('reads dead only when every recipient failed', () => {
    const failed = [{ userId: 'a', status: 'failed' as const, reason: 'no-phone' }]
    expect(bucketPostToHistory(post('p', 1, { mine: null, recipients: failed })).status).toBe(
      'dead',
    )
    const mixed = [...failed, { userId: 'b', status: 'sent' as const }]
    expect(bucketPostToHistory(post('p', 1, { mine: null, recipients: mixed })).status).toBe('sent')
  })

  it('merges newest first and cuts at the limit', () => {
    const merged = mergeBucketPosts([outbox('o1', 300), outbox('o2', 100)], [post('p', 200)], {
      limit: 2,
    })
    expect(merged.map((r) => r.id)).toEqual(['o1', 'bucket-post:p'])
  })

  it('honours the filters and the cursor of the page it joins', () => {
    const posts = [post('p', 200)]
    expect(mergeBucketPosts([], posts, { ...base, ruleIds: ['rule-1'] })).toEqual([])
    expect(mergeBucketPosts([], posts, { ...base, deviceIds: [7] })).toEqual([])
    expect(mergeBucketPosts([], posts, { ...base, since: 201 })).toEqual([])
    expect(mergeBucketPosts([], posts, { ...base, until: 199 })).toEqual([])
    expect(mergeBucketPosts([], posts, { ...base, targetIds: ['other'] })).toEqual([])
    expect(mergeBucketPosts([], posts, { ...base, until: 200, untilId: 'bucket-post:p' })).toEqual(
      [],
    )
    expect(mergeBucketPosts([], posts, base)).toHaveLength(1)
  })
})
