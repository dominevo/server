/**
 * group-post-history — external posts to a notifier group, shown in the delivery History.
 *
 * A post has no rule and no camera, so it is not an outbox row: the group cap keeps its own record
 * (`notificationGroups.history`, an administrator's) and this module maps it onto the history entry
 * shape and merges it into one page, newest first, under the same cursor. The merged top `limit` is
 * exact because each source supplied its own newest `limit`.
 */
import type { GroupPost, IScopedLogger, NcHistoryEntry } from '@dominevo/types'
import type { OwnHistoryPage, OwnHistoryQuery } from './own-history.js'

/** The rule id every group post carries in the history: it has no rule. */
export const GROUP_POST_RULE_ID = 'group-post'

/** The row an external post to a notifier group becomes. `dead` only when no member took it. */
export function groupPostToHistory(post: GroupPost): NcHistoryEntry {
  const failedAll = post.members.length > 0 && post.members.every((m) => m.status === 'failed')
  return {
    id: `${GROUP_POST_RULE_ID}:${post.id}`,
    ruleId: GROUP_POST_RULE_ID,
    ruleName: post.groupName,
    delivery: 'system-event',
    targetId: post.groupId,
    deviceId: 0,
    recordKind: 'system-event',
    recordId: post.id,
    status: failedAll ? 'dead' : 'sent',
    attempts: 1,
    createdAt: post.createdAt,
    updatedAt: post.createdAt,
    ...(failedAll
      ? { error: post.members.find((m) => m.detail !== undefined)?.detail ?? 'failed' }
      : {}),
    subject: { className: 'message', zones: [], timestamp: post.createdAt },
    ...(post.title !== undefined ? { title: post.title } : {}),
    body: post.body,
    groupPost: {
      groupId: post.groupId,
      groupName: post.groupName,
      priority: post.priority,
      senderUserId: post.senderUserId,
      members: post.members.map((m) => ({
        targetId: m.targetId,
        status: m.status,
        ...(m.detail !== undefined ? { reason: m.detail } : {}),
      })),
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

function newestFirst(a: NcHistoryEntry, b: NcHistoryEntry): number {
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/**
 * The page with the posts merged in, newest first (a shared millisecond broken by id, descending).
 *
 * A page whose outbox scan stopped at its bound (`truncated`) tells the client to resume from
 * `resumeUntil`, skipping everything between. The posts therefore join only down to that instant
 * (older ones are the next page's), and when the merge cuts rows above it the resume point moves up
 * to the oldest row kept: a client following `resumeUntil` never steps over a post.
 */
export function mergeGroupPage(
  page: OwnHistoryPage,
  groupPosts: readonly GroupPost[],
  query: OwnHistoryQuery,
): OwnHistoryPage {
  const floor = page.truncated ? page.resumeUntil : undefined
  const bounded: OwnHistoryQuery =
    floor === undefined ? query : { ...query, since: Math.max(query.since ?? floor, floor) }
  const rows = groupPosts.map(groupPostToHistory).filter((row) => matches(row, bounded))
  if (rows.length === 0) return page
  const all = [...page.entries, ...rows].sort(newestFirst)
  const entries = all.slice(0, query.limit)
  const oldest = entries[entries.length - 1]
  const cut = all.length > entries.length
  const resumeUntil = floor !== undefined && cut && oldest !== undefined ? oldest.createdAt : floor
  return {
    entries,
    truncated: page.truncated,
    ...(resumeUntil !== undefined ? { resumeUntil } : {}),
  }
}

/** One read of the external posts to groups (`notificationGroups.history`, an administrator's). */
export type GroupPostReader = (query: {
  readonly since?: number
  readonly until?: number
  readonly limit: number
}) => Promise<readonly GroupPost[]>

/**
 * The page with the group posts merged in. Groups are administrator-owned: only a reader who asked
 * for everything sees their posts. A failed read leaves the page as it was, and says so.
 */
export async function withGroupPosts(
  read: GroupPostReader | undefined,
  logger: IScopedLogger,
  who: { readonly userId: string; readonly all: boolean },
  page: OwnHistoryPage,
  query: OwnHistoryQuery,
  label: string,
): Promise<OwnHistoryPage> {
  if (read === undefined || !who.all) return page
  let posts: readonly GroupPost[] = []
  try {
    posts = await read({
      ...(query.since !== undefined ? { since: query.since } : {}),
      ...(query.until !== undefined ? { until: query.until } : {}),
      limit: query.limit,
    })
  } catch (err: unknown) {
    logger.warn(`${label}: the group posts could not be read, served without them`, {
      meta: { userId: who.userId, error: err instanceof Error ? err.message : String(err) },
    })
  }
  return posts.length === 0 ? page : mergeGroupPage(page, posts, query)
}
