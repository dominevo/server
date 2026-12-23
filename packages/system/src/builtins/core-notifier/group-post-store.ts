import { type GroupPost, type RecordKindHandle, type RecordsAccess } from '@dominevo/types'
import { groupPostRecordKinds } from './group-post-records.js'

const PAGE = 200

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
  private constructor(private readonly posts: RecordKindHandle<GroupPost>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): GroupPostStore {
    return new GroupPostStore(records.kind(groupPostRecordKinds['notification-group-posts']))
  }

  async put(post: GroupPost): Promise<void> {
    await this.posts.put({ id: post.id, at: post.createdAt, data: post })
  }

  async remove(id: string): Promise<void> {
    await this.posts.delete(id)
  }

  /** Newest first. */
  async read(query: GroupPostQuery): Promise<readonly GroupPost[]> {
    const groups = this.groupsOf(query)
    return groups === null ? this.readAll(query) : this.readGroups(groups, query)
  }

  /** The groups a read is limited to, or `null` for every group. */
  private groupsOf(query: GroupPostQuery): readonly string[] | null {
    if (query.groupId !== undefined) {
      if (query.groupIds !== undefined && !query.groupIds.has(query.groupId)) return []
      return [query.groupId]
    }
    return query.groupIds === undefined ? null : [...query.groupIds]
  }

  /** Each group through the `by_group` index (the newest `limit` of it), then the newest `limit` of all. */
  private async readGroups(
    groups: readonly string[],
    query: GroupPostQuery,
  ): Promise<readonly GroupPost[]> {
    const window = {
      ...(query.since === undefined ? {} : { gte: query.since }),
      ...(query.until === undefined ? {} : { lte: query.until }),
    }
    const perGroup = await Promise.all(
      groups.map(async (groupId) => {
        const page = await this.posts.query({
          where: {
            groupId,
            ...(Object.keys(window).length === 0 ? {} : { createdAt: window }),
          },
          desc: true,
          limit: Math.min(query.limit, PAGE),
        })
        return page.records.map((row) => row.data)
      }),
    )
    return perGroup
      .flat()
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
      .slice(0, query.limit)
  }

  /** Every group: the newest rows by time. The scan bound is only ever spent here, on rows that all count. */
  private async readAll(query: GroupPostQuery): Promise<readonly GroupPost[]> {
    const out: GroupPost[] = []
    let cursor: string | undefined
    do {
      const page = await this.posts.query({
        order: 'at',
        desc: true,
        limit: Math.min(query.limit - out.length, PAGE),
        ...(query.since === undefined ? {} : { atFrom: query.since }),
        ...(query.until === undefined ? {} : { atTo: query.until }),
        ...(cursor === undefined ? {} : { cursor }),
      })
      for (const row of page.records) out.push(row.data)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined && out.length < query.limit)
    return out
  }
}
