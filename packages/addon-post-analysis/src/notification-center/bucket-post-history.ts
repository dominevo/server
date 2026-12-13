/**
 * bucket-post-history — external posts to a notification bucket, shown in the delivery History.
 *
 * A post has no rule and no camera, so it is not an outbox row: the bucket cap keeps its own record
 * (`notificationBuckets.history`, already narrowed to what the reader may see) and this module maps
 * it onto the history entry shape and merges it into one page, newest first, under the same cursor.
 * The merged top `limit` is exact because each source supplied its own newest `limit`.
 */
import type { BucketPostView, NcHistoryEntry } from '@dominevo/types'
import { bucketTargetId } from '@dominevo/types'
import type { OwnHistoryQuery } from './own-history.js'

/** The rule id every bucket post carries in the history: it has no rule. */
export const BUCKET_POST_RULE_ID = 'bucket-post'

/** The row a post becomes: a delivered system message, `dead` only when nothing reached anyone. */
export function bucketPostToHistory(post: BucketPostView): NcHistoryEntry {
  const outcomes =
    post.recipients.length > 0 ? post.recipients : post.mine !== null ? [post.mine] : []
  const failedAll = outcomes.length > 0 && outcomes.every((o) => o.status === 'failed')
  return {
    id: `${BUCKET_POST_RULE_ID}:${post.id}`,
    ruleId: BUCKET_POST_RULE_ID,
    ruleName: post.bucketName,
    delivery: 'system-event',
    targetId: bucketTargetId(post.bucketId),
    deviceId: 0,
    recordKind: 'system-event',
    recordId: post.id,
    status: failedAll ? 'dead' : 'sent',
    attempts: 1,
    createdAt: post.createdAt,
    updatedAt: post.createdAt,
    ...(failedAll
      ? { error: outcomes.find((o) => o.reason !== undefined)?.reason ?? 'failed' }
      : {}),
    subject: { className: 'message', zones: [], timestamp: post.createdAt },
    ...(post.title !== undefined ? { title: post.title } : {}),
    body: post.body,
    bucketPost: {
      bucketId: post.bucketId,
      bucketName: post.bucketName,
      priority: post.priority,
      senderUserId: post.senderUserId,
      mine: post.mine,
      recipients: post.recipients,
    },
  }
}

/** Does a post row survive the filters of the page it joins? Every filter is a set; absent = no narrowing. */
function matches(row: NcHistoryEntry, query: OwnHistoryQuery): boolean {
  if (query.ruleIds !== undefined && !query.ruleIds.includes(row.ruleId)) return false
  if (query.deviceIds !== undefined && !query.deviceIds.includes(row.deviceId)) return false
  if (query.statuses !== undefined && !query.statuses.includes(row.status)) return false
  if (query.kinds !== undefined && !query.kinds.includes(row.recordKind)) return false
  if (query.targetIds !== undefined && !query.targetIds.includes(row.targetId)) return false
  if (query.since !== undefined && row.createdAt < query.since) return false
  if (query.until !== undefined) {
    if (row.createdAt > query.until) return false
    if (row.createdAt === query.until && query.untilId !== undefined && row.id >= query.untilId) {
      return false
    }
  }
  return true
}

/** The page with the posts merged in, newest first (a shared millisecond broken by id, descending). */
export function mergeBucketPosts(
  entries: readonly NcHistoryEntry[],
  posts: readonly BucketPostView[],
  query: OwnHistoryQuery,
): readonly NcHistoryEntry[] {
  const rows = posts.map(bucketPostToHistory).filter((row) => matches(row, query))
  if (rows.length === 0) return entries
  return [...entries, ...rows]
    .sort((a, b) =>
      a.createdAt !== b.createdAt
        ? b.createdAt - a.createdAt
        : a.id < b.id
          ? 1
          : a.id > b.id
            ? -1
            : 0,
    )
    .slice(0, query.limit)
}
