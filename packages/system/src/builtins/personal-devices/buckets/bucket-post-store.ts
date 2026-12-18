import {
  type BucketPerson,
  type BucketPost,
  type BucketPostView,
  type IScopedLogger,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { personalDeviceBucketRecordKinds } from './bucket-records.js'

const PAGE = 200
/** The most rows one read scans: a person's history is the newest of these they appear in. */
export const SCAN_MAX = 2_000

export interface BucketPostQuery {
  readonly since?: number | undefined
  readonly until?: number | undefined
  readonly limit: number
}

/** Who reads the history, and how much of it. */
export type BucketPostReader =
  | { readonly kind: 'person'; readonly person: BucketPerson }
  | { readonly kind: 'everyone' }

/** The one reader and writer of the external-post history. */
export class BucketPostStore {
  private constructor(
    private readonly posts: RecordKindHandle<BucketPost>,
    private readonly logger: IScopedLogger | undefined,
  ) {}

  static of(records: Pick<RecordsAccess, 'kind'>, logger?: IScopedLogger): BucketPostStore {
    return new BucketPostStore(
      records.kind(personalDeviceBucketRecordKinds['notification-bucket-posts']),
      logger,
    )
  }

  async put(post: BucketPost): Promise<void> {
    await this.posts.put({ id: post.id, at: post.createdAt, data: post })
  }

  /** Newest first. A person reads the posts they sent or received; `everyone` reads every post and recipient. */
  async read(reader: BucketPostReader, query: BucketPostQuery): Promise<readonly BucketPostView[]> {
    const out: BucketPostView[] = []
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
        const view = viewOf(row.data, reader)
        if (view !== null) out.push(view)
        if (out.length >= query.limit) return out
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined && scanned < SCAN_MAX)
    if (cursor !== undefined) {
      // Older rows exist that this read never looked at: the history is cut, not complete.
      this.logger?.warn('bucket post history: the scan hit its bound, older posts were not read', {
        meta: {
          scanned,
          scanMax: SCAN_MAX,
          returned: out.length,
          wanted: query.limit,
          reader: reader.kind,
        },
      })
    }
    return out
  }
}

function viewOf(post: BucketPost, reader: BucketPostReader): BucketPostView | null {
  const { recipients, ...rest } = post
  if (reader.kind === 'everyone') return { ...rest, mine: null, recipients: [...recipients] }
  const mine = recipients.find((r) => r.userId === reader.person.userId) ?? null
  if (mine === null && post.senderUserId !== reader.person.userId) return null
  return { ...rest, mine, recipients: [] }
}
