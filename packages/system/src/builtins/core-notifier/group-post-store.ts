import {
  type GroupPost,
  type IScopedLogger,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { groupPostRecordKinds } from './group-post-records.js'

const PAGE = 200
/** The most rows one read scans for a group filter: the history is the newest of these that match. */
export const GROUP_POST_SCAN_MAX = 2_000

export interface GroupPostQuery {
  readonly groupId?: string | undefined
  /** Only the posts of these groups (an owner's own); `groupId` narrows further. */
  readonly groupIds?: ReadonlySet<string> | undefined
  readonly since?: number | undefined
  readonly until?: number | undefined
  readonly limit: number
}

/** The one reader and writer of the external-post history of groups. */
export class GroupPostStore {
  private constructor(
    private readonly posts: RecordKindHandle<GroupPost>,
    private readonly logger: IScopedLogger | undefined,
  ) {}

  static of(records: Pick<RecordsAccess, 'kind'>, logger?: IScopedLogger): GroupPostStore {
    return new GroupPostStore(
      records.kind(groupPostRecordKinds['notification-group-posts']),
      logger,
    )
  }

  async put(post: GroupPost): Promise<void> {
    await this.posts.put({ id: post.id, at: post.createdAt, data: post })
  }

  /** Newest first. */
  async read(query: GroupPostQuery): Promise<readonly GroupPost[]> {
    const out: GroupPost[] = []
    let cursor: string | undefined
    let scanned = 0
    do {
      const page = await this.posts.query({
        order: 'at',
        desc: true,
        limit: PAGE,
        ...(query.since === undefined ? {} : { atFrom: query.since }),
        ...(query.until === undefined ? {} : { atTo: query.until }),
        ...(cursor === undefined ? {} : { cursor }),
      })
      for (const row of page.records) {
        scanned += 1
        if (query.groupId !== undefined && row.data.groupId !== query.groupId) continue
        if (query.groupIds !== undefined && !query.groupIds.has(row.data.groupId)) continue
        out.push(row.data)
        if (out.length >= query.limit) return out
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined && scanned < GROUP_POST_SCAN_MAX)
    if (cursor !== undefined) {
      // Older rows exist that this read never looked at: the history is cut, not complete.
      this.logger?.warn('group post history: the scan hit its bound, older posts were not read', {
        meta: {
          scanned,
          scanMax: GROUP_POST_SCAN_MAX,
          returned: out.length,
          wanted: query.limit,
        },
      })
    }
    return out
  }
}
