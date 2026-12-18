import {
  type BucketUserState,
  BUCKET_DEFAULT_COLOR,
  type NotificationBucket,
  type RecordKindHandle,
  type RecordsAccess,
  SYSTEM_BUCKET_IDS,
} from '@dominevo/types'
import { personalDeviceBucketRecordKinds } from './bucket-records.js'

const PAGE = 500

const SYSTEM_BUCKETS: readonly {
  readonly id: string
  readonly name: string
  readonly glyph: NotificationBucket['glyph']
  readonly color: string
}[] = [
  { id: SYSTEM_BUCKET_IDS.admin, name: 'Admin', glyph: 'gear', color: '#6B7280' },
  { id: SYSTEM_BUCKET_IDS.alarm, name: 'Alarm', glyph: 'alarm', color: '#DC2626' },
  { id: SYSTEM_BUCKET_IDS.regular, name: 'Regular', glyph: 'bell', color: BUCKET_DEFAULT_COLOR },
  { id: SYSTEM_BUCKET_IDS.media, name: 'Media', glyph: 'package', color: '#8B5CF6' },
  { id: SYSTEM_BUCKET_IDS.home, name: 'Home', glyph: 'home', color: '#16A34A' },
]

function stateId(bucketId: string, userId: string): string {
  return `${bucketId}:${userId}`
}

/** The one reader and writer of the bucket rows and of each user's state of a bucket. */
export class BucketStore {
  private constructor(
    private readonly buckets: RecordKindHandle<NotificationBucket>,
    private readonly states: RecordKindHandle<BucketUserState>,
  ) {}

  static of(records: Pick<RecordsAccess, 'kind'>): BucketStore {
    return new BucketStore(
      records.kind(personalDeviceBucketRecordKinds['notification-buckets']),
      records.kind(personalDeviceBucketRecordKinds['notification-bucket-user-state']),
    )
  }

  /** Put each system bucket that is missing. A row that exists is never touched. */
  async seedSystemBuckets(now: number): Promise<number> {
    let seeded = 0
    for (const def of SYSTEM_BUCKETS) {
      if ((await this.buckets.get(def.id)) !== null) continue
      await this.buckets.put({
        id: def.id,
        data: {
          ...def,
          system: true,
          ownerUserId: null,
          grants: [],
          createdAt: now,
          updatedAt: now,
        },
      })
      seeded += 1
    }
    return seeded
  }

  async get(id: string): Promise<NotificationBucket | null> {
    return (await this.buckets.get(id))?.data ?? null
  }

  async list(): Promise<readonly NotificationBucket[]> {
    const out: NotificationBucket[] = []
    let cursor: string | undefined
    do {
      const page = await this.buckets.query({
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) out.push(row.data)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  async put(bucket: NotificationBucket): Promise<void> {
    await this.buckets.put({ id: bucket.id, data: bucket })
  }

  /** Delete a bucket and every user's state of it. */
  async delete(id: string): Promise<boolean> {
    for (const state of await this.statesOfBucket(id)) {
      await this.states.delete(stateId(id, state.userId))
    }
    return this.buckets.delete(id)
  }

  async getState(bucketId: string, userId: string): Promise<BucketUserState | null> {
    return (await this.states.get(stateId(bucketId, userId)))?.data ?? null
  }

  async putState(state: BucketUserState): Promise<void> {
    await this.states.put({ id: stateId(state.bucketId, state.userId), data: state })
  }

  /** Every state of one user, by bucket id. */
  async statesOfUser(userId: string): Promise<ReadonlyMap<string, BucketUserState>> {
    const out = new Map<string, BucketUserState>()
    for (const state of await this.allStates()) {
      if (state.userId === userId) out.set(state.bucketId, state)
    }
    return out
  }

  private async statesOfBucket(bucketId: string): Promise<readonly BucketUserState[]> {
    return (await this.allStates()).filter((state) => state.bucketId === bucketId)
  }

  private async allStates(): Promise<readonly BucketUserState[]> {
    const out: BucketUserState[] = []
    let cursor: string | undefined
    do {
      const page = await this.states.query({
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) out.push(row.data)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }
}
