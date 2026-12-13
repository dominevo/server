import {
  type BucketGrant,
  type BucketMessage,
  type BucketPerson,
  type BucketSendSummary,
  type BucketView,
  BUCKET_DEFAULT_COLOR,
  type CapCaller,
  type INotificationBucketsProvider,
  type IScopedLogger,
  type NotificationBucket,
  type NotificationBucketCreateInput,
  type NotificationBucketSetMyStateInput,
  type NotificationBucketUpdateInput,
  bucketManagedBy,
  bucketTargetId,
  bucketVisibleTo,
} from '@dominevo/types'
import { bucketError } from './bucket-errors.js'
import type { BucketSendLimiter } from './bucket-send-limiter.js'
import type { BucketStore } from './bucket-store.js'

/** What the service needs of the fan-out: one post to one bucket. */
export type BucketDeliver = (
  bucket: NotificationBucket,
  message: BucketMessage,
  sender: string,
) => Promise<BucketSendSummary>

export interface BucketServicePorts {
  readonly store: BucketStore
  readonly deliver: BucketDeliver
  readonly limiter: BucketSendLimiter
  readonly now: () => number
  readonly newId: () => string
  readonly logger: IScopedLogger
}

/** Grants without the owner, one per user, `manage` winning over `receive`. */
function tidyGrants(
  grants: readonly BucketGrant[],
  ownerUserId: string | null,
): readonly BucketGrant[] {
  const byUser = new Map<string, BucketGrant>()
  for (const grant of grants) {
    if (grant.userId === ownerUserId) continue
    const kept = byUser.get(grant.userId)
    if (kept === undefined || (kept.level === 'receive' && grant.level === 'manage')) {
      byUser.set(grant.userId, grant)
    }
  }
  return [...byUser.values()]
}

function personOf(caller: CapCaller): BucketPerson {
  return { userId: caller.userId, isAdmin: caller.isAdmin }
}

/**
 * The `notification-buckets` provider. Every method keys on the caller's own `userId`: nothing
 * here lists another user's buckets, so the cap may be minted into a person's token. A bucket the
 * caller cannot see is `not-found`, never `not-allowed`, so its existence stays private.
 */
export class BucketService implements INotificationBucketsProvider {
  constructor(private readonly ports: BucketServicePorts) {}

  async list(input: { readonly caller: CapCaller }): Promise<{ readonly buckets: BucketView[] }> {
    const person = personOf(input.caller)
    const states = await this.ports.store.statesOfUser(person.userId)
    const buckets: BucketView[] = []
    for (const bucket of await this.ports.store.list()) {
      if (!bucketVisibleTo(bucket, person)) continue
      buckets.push(this.viewOf(bucket, person, states.get(bucket.id)))
    }
    return { buckets }
  }

  async create(input: NotificationBucketCreateInput & { readonly caller: CapCaller }) {
    const now = this.ports.now()
    const bucket: NotificationBucket = {
      id: this.ports.newId(),
      name: input.name,
      glyph: input.glyph,
      color: input.color ?? BUCKET_DEFAULT_COLOR,
      system: false,
      ownerUserId: input.caller.userId,
      grants: [...tidyGrants(input.grants ?? [], input.caller.userId)],
      createdAt: now,
      updatedAt: now,
    }
    await this.ports.store.put(bucket)
    this.ports.logger.info('notification bucket created', {
      meta: { bucketId: bucket.id, owner: bucket.ownerUserId, grants: bucket.grants.length },
    })
    return this.viewOf(bucket, personOf(input.caller), undefined)
  }

  async update(input: NotificationBucketUpdateInput & { readonly caller: CapCaller }) {
    const person = personOf(input.caller)
    const bucket = await this.managed(input.id, person)
    if (bucket.system && input.grants !== undefined) throw bucketError('system-bucket')
    const next: NotificationBucket = {
      ...bucket,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.glyph === undefined ? {} : { glyph: input.glyph }),
      ...(input.color === undefined ? {} : { color: input.color }),
      ...(input.grants === undefined
        ? {}
        : { grants: [...tidyGrants(input.grants, bucket.ownerUserId)] }),
      updatedAt: this.ports.now(),
    }
    await this.ports.store.put(next)
    const state = (await this.ports.store.statesOfUser(person.userId)).get(next.id)
    return this.viewOf(next, person, state)
  }

  async delete(input: { readonly id: string; readonly caller: CapCaller }) {
    const person = personOf(input.caller)
    const bucket = await this.visible(input.id, person)
    if (bucket.system) throw bucketError('system-bucket')
    if (!person.isAdmin && bucket.ownerUserId !== person.userId) throw bucketError('not-allowed')
    await this.ports.store.delete(bucket.id)
    this.ports.limiter.forget(bucket.id)
    this.ports.logger.info('notification bucket deleted', {
      meta: { bucketId: bucket.id, by: person.userId },
    })
    return { deleted: true as const }
  }

  async setMyState(input: NotificationBucketSetMyStateInput & { readonly caller: CapCaller }) {
    const person = personOf(input.caller)
    const bucket = await this.visible(input.id, person)
    const previous = await this.ports.store.getState(bucket.id, person.userId)
    const next = {
      bucketId: bucket.id,
      userId: person.userId,
      muted: input.muted ?? previous?.muted ?? false,
      customName:
        input.customName === undefined ? (previous?.customName ?? null) : input.customName,
    }
    await this.ports.store.putState(next)
    return this.viewOf(bucket, person, next)
  }

  async sendMessage(input: {
    readonly id: string
    readonly message: BucketMessage
    readonly caller: CapCaller
  }): Promise<BucketSendSummary> {
    const person = personOf(input.caller)
    const bucket = await this.managed(input.id, person)
    const admission = this.ports.limiter.admit(bucket.id, this.ports.now())
    if (!admission.allowed) {
      this.ports.logger.warn('notification bucket post refused: rate limited', {
        meta: { bucketId: bucket.id, by: person.userId, retryAfterMs: admission.retryAfterMs },
      })
      throw bucketError('rate-limited', Math.ceil(admission.retryAfterMs / 1000))
    }
    return this.ports.deliver(bucket, input.message, person.userId)
  }

  /**
   * The buckets a user may address a rule to: the ones they manage. The caller's own answer
   * unless the call is in-process (no caller: the notification center asking for a user) or the
   * caller is an administrator, who may ask for another user.
   */
  async usableBy(input: {
    readonly userId?: string | undefined
    readonly caller?: CapCaller | undefined
  }) {
    const caller = input.caller
    const person: BucketPerson =
      caller === undefined
        ? { userId: input.userId ?? '', isAdmin: false }
        : caller.isAdmin && input.userId !== undefined && input.userId !== caller.userId
          ? { userId: input.userId, isAdmin: false }
          : personOf(caller)
    if (person.userId === '') return { bucketIds: [], targetIds: [] }
    const ids: string[] = []
    for (const bucket of await this.ports.store.list()) {
      if (bucketManagedBy(bucket, person)) ids.push(bucket.id)
    }
    return { bucketIds: ids, targetIds: ids.map(bucketTargetId) }
  }

  private viewOf(
    bucket: NotificationBucket,
    person: BucketPerson,
    state: { readonly muted: boolean; readonly customName: string | null } | undefined,
  ): BucketView {
    return {
      ...bucket,
      muted: state?.muted ?? false,
      customName: state?.customName ?? null,
      canManage: bucketManagedBy(bucket, person),
    }
  }

  /** The bucket, or `not-found` when it does not exist or the caller can neither receive nor manage it. */
  private async visible(id: string, person: BucketPerson): Promise<NotificationBucket> {
    const bucket = await this.ports.store.get(id)
    if (bucket === null || !bucketVisibleTo(bucket, person)) throw bucketError('not-found')
    return bucket
  }

  private async managed(id: string, person: BucketPerson): Promise<NotificationBucket> {
    const bucket = await this.visible(id, person)
    if (!bucketManagedBy(bucket, person)) throw bucketError('not-allowed')
    return bucket
  }
}
