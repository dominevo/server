import {
  type BucketPerson,
  type BucketRecipientOutcome,
  type BucketSendSummary,
  type GroupMemberOutcome,
  type IScopedLogger,
  type Notification,
  NOTIFICATION_CATEGORY_SPECS,
  type RecipientTarget,
  type BucketImage,
  type BucketUserState,
  audienceDeviceFallback,
  muteAt,
  categoryForTarget,
  errMsg,
  isAudienceTarget,
  resolveAudience,
} from '@dominevo/types'
import { appTargetId } from '../notify/app-target-kind.js'
import type { PhoneMutes } from '../notify/phone-mutes.js'
import type { PushSendResult } from '../push/personal-push-service.js'
import { type BucketPushIdentity, categoryPushIdentity } from '../push/push-payload.js'
import { BucketDeliveredLedger, bucketNotificationKey } from './bucket-delivered-ledger.js'

export interface BucketFanoutUser {
  readonly id: string
  readonly isAdmin: boolean
  /** A disabled account is never pushed to. */
  readonly disabled: boolean
}

export interface BucketFanoutPorts {
  readonly logger: IScopedLogger
  readonly now: () => number
  /** Every user of the hub. A read that fails fails the send, so the outbox retries it. */
  users(): Promise<readonly BucketFanoutUser[]>
  /** Which of `userIds` may open the camera (`auth.usersWhoSeeDevice`). */
  usersWhoSeeDevice(deviceId: number, userIds: readonly string[]): Promise<readonly string[]>
  /** The device ids of the registered phones of each of `userIds`; one read of the registrations per send. */
  phonesByUser(userIds: readonly string[]): Promise<ReadonlyMap<string, readonly number[]>>
  stateOf(bucketId: string, userId: string): Promise<BucketUserState | null>
  /**
   * The mute of each phone. An audience send (no bucket row) is muted per phone on its category id;
   * absent, an audience send is muted by nobody.
   */
  readonly phoneMutes?: PhoneMutes
  /**
   * The image of a stored bucket, `undefined` when it has none. An audience names no row of its
   * own, so the image of its CATEGORY's system bucket is read here (planning#1281). Throws on a
   * failed read: the send keeps the glyph.
   */
  imageOf?(bucketId: string): Promise<BucketImage | undefined>
  send(
    deviceId: number,
    notification: Notification,
    identity: BucketPushIdentity,
  ): Promise<PushSendResult>
}

export interface BucketDeliveryReport {
  readonly success: boolean
  readonly error?: string
  readonly members: readonly GroupMemberOutcome[]
  readonly summary: BucketSendSummary
  /** What happened to each person the bucket reached: the notification history keeps it. */
  readonly recipients: readonly BucketRecipientOutcome[]
}

function pushError(result: PushSendResult): string | null {
  switch (result.status) {
    case 'sent':
      return null
    case 'push-lost':
    case 'refused':
    case 'not-sendable':
    case 'failed':
      return `${result.status}: ${result.reason}`
    case 'rate-limited':
      return 'rate-limited'
    case 'no-registration':
    case 'relay-disabled':
      return result.status
  }
}

/**
 * A send to a bucket is one push per phone of every recipient: the people the bucket reaches, who
 * may see the notification's camera, and who have not muted it. The mute wins whatever the
 * priority. A phone that already got a notification is remembered, so the outbox retrying a
 * partial failure re-sends only the phones that failed.
 */
export class BucketFanout {
  private readonly ledger: BucketDeliveredLedger

  constructor(private readonly ports: BucketFanoutPorts) {
    this.ledger = new BucketDeliveredLedger(ports.now)
  }

  async deliver(
    target: RecipientTarget,
    notification: Notification,
  ): Promise<BucketDeliveryReport> {
    const { logger } = this.ports
    // A group is its own id. An audience has none: its mute and its retry ledger are the
    // CATEGORY's, which is a system bucket id (the id a person's mute of that bucket already sits on).
    const scopeId = scopeIdOf(target, notification)
    const key = bucketNotificationKey(notification)
    const tags =
      notification.deviceId === undefined ? undefined : { deviceId: notification.deviceId }
    let recipients: readonly string[]
    let phones: ReadonlyMap<string, readonly number[]>
    const outcomes: BucketRecipientOutcome[] = []
    try {
      recipients = await this.recipientsOf(target, scopeId, notification, outcomes)
      phones = await this.ports.phonesByUser(recipients)
    } catch (err: unknown) {
      logger.warn('bucket send failed: the recipients could not be resolved', {
        ...(tags === undefined ? {} : { tags }),
        meta: { bucketId: scopeId, error: errMsg(err) },
      })
      return {
        success: false,
        error: `the recipients of the bucket could not be resolved: ${errMsg(err)}`,
        members: [],
        summary: { sent: 0, failed: 0, muted: 0, skipped: 0 },
        recipients: outcomes,
      }
    }
    const audienceImage = await this.audienceImageOf(target, scopeId, tags)
    const members: GroupMemberOutcome[] = []
    const byUser = new Map<string, GroupMemberOutcome[]>()
    let skipped = outcomes.length
    const work: Promise<void>[] = []
    for (const userId of recipients) {
      const userPhones = phones.get(userId) ?? []
      if (userPhones.length === 0) {
        skipped += 1
        outcomes.push({ userId, status: 'skipped', reason: 'no-phone' })
        logger.info('bucket send skipped: the recipient has no registered phone', {
          ...(tags === undefined ? {} : { tags }),
          meta: { bucketId: scopeId, userId },
        })
        continue
      }
      let state: BucketUserState | null = null
      try {
        // An audience has no row: its mute is the phone's, read below from memory.
        if (!isAudienceTarget(target)) state = await this.ports.stateOf(scopeId, userId)
      } catch (err: unknown) {
        logger.warn('bucket send failed for a recipient: their settings could not be read', {
          ...(tags === undefined ? {} : { tags }),
          meta: { bucketId: scopeId, userId, error: errMsg(err) },
        })
        const failed: GroupMemberOutcome = {
          targetId: appTargetId(userPhones[0] ?? 0),
          status: 'failed',
          error: `settings of the bucket could not be read: ${errMsg(err)}`,
        }
        members.push(failed)
        outcomes.push({
          userId,
          status: 'failed',
          reason: 'settings-unreadable',
        })
        continue
      }
      const mine: GroupMemberOutcome[] = []
      byUser.set(userId, mine)
      for (const deviceId of userPhones) {
        const targetId = appTargetId(deviceId)
        const mute = isAudienceTarget(target)
          ? (this.ports.phoneMutes?.readAt(deviceId, scopeId) ?? { muted: false, until: null })
          : muteAt(state, this.ports.now())
        if (mute.muted) {
          logger.info('bucket send skipped: the recipient muted the bucket or category', {
            tags: { deviceId },
            meta: { bucketId: scopeId, userId, mutedUntil: mute.until },
          })
          mine.push({ targetId, status: 'skipped', reason: 'recipient-muted' })
          continue
        }
        if (this.ledger.was(scopeId, key, deviceId)) {
          mine.push({
            targetId,
            status: 'skipped',
            reason: 'already-delivered',
          })
          continue
        }
        const identity = identityOf(target, notification, state, audienceImage)
        work.push(this.pushTo(scopeId, key, deviceId, notification, identity, mine))
      }
    }
    await Promise.all(work)
    for (const [userId, mine] of byUser) {
      members.push(...mine)
      outcomes.push(outcomeOf(userId, mine))
    }
    const sent = members.filter((m) => m.status === 'sent').length
    const failed = members.filter((m) => m.status === 'failed')
    const muted = members.filter(
      (m) => m.status === 'skipped' && m.reason === 'recipient-muted',
    ).length
    if (sent + failed.length + muted === 0) {
      logger.info('bucket send reached no phone: no recipient has a registered phone', {
        ...(tags === undefined ? {} : { tags }),
        meta: { bucketId: scopeId, recipients: recipients.length },
      })
    }
    const summary: BucketSendSummary = {
      sent,
      failed: failed.length,
      muted,
      skipped,
    }
    if (failed.length === 0) return { success: true, members, summary, recipients: outcomes }
    return {
      success: false,
      error: `bucket delivery failed for ${failed.length} phone(s): ${failed
        .map((m) => (m.status === 'failed' ? `${m.targetId}: ${m.error}` : ''))
        .join('; ')}`,
      members,
      summary,
      recipients: outcomes,
    }
  }

  /** The image of the category an audience send wears; a failed read keeps the glyph and says so. */
  private async audienceImageOf(
    target: RecipientTarget,
    scopeId: string,
    tags: { readonly deviceId: number } | undefined,
  ): Promise<BucketImage | undefined> {
    if (!isAudienceTarget(target) || this.ports.imageOf === undefined) return undefined
    try {
      return await this.ports.imageOf(scopeId)
    } catch (err: unknown) {
      this.ports.logger.warn(
        'bucket send: the image of the category could not be read, the glyph is used',
        {
          ...(tags === undefined ? {} : { tags }),
          meta: { bucketId: scopeId, error: errMsg(err) },
        },
      )
      return undefined
    }
  }

  private async pushTo(
    scopeId: string,
    key: string,
    deviceId: number,
    notification: Notification,
    identity: BucketPushIdentity,
    members: GroupMemberOutcome[],
  ): Promise<void> {
    const targetId = appTargetId(deviceId)
    try {
      const failure = pushError(await this.ports.send(deviceId, notification, identity))
      if (failure === null) {
        this.ledger.mark(scopeId, key, deviceId)
        members.push({ targetId, status: 'sent' })
      } else {
        members.push({ targetId, status: 'failed', error: failure })
      }
    } catch (err: unknown) {
      this.ports.logger.warn('bucket push threw', {
        tags: { deviceId },
        meta: { bucketId: scopeId, error: errMsg(err) },
      })
      members.push({ targetId, status: 'failed', error: errMsg(err) })
    }
  }

  /**
   * Who the bucket reaches, narrowed to who may see the camera and is not disabled. A person left
   * out is said in `left`. Throws when a read fails.
   */
  private async recipientsOf(
    target: RecipientTarget,
    scopeId: string,
    notification: Notification,
    left: BucketRecipientOutcome[],
  ): Promise<readonly string[]> {
    const tags =
      notification.deviceId === undefined ? undefined : { deviceId: notification.deviceId }
    if (audienceDeviceFallback(target, notification)) {
      this.ports.logger.info(
        'audience send with no camera: whoever sees the device falls back to administrators',
        { meta: { category: categoryForTarget(target, notification) } },
      )
    }
    const reached: string[] = []
    for (const user of await this.ports.users()) {
      const person: BucketPerson = { userId: user.id, isAdmin: user.isAdmin }
      if (!resolveAudience(target, notification, person)) continue
      if (user.disabled) {
        this.ports.logger.info('bucket send skipped: the recipient account is disabled', {
          ...(tags === undefined ? {} : { tags }),
          meta: { bucketId: scopeId, userId: user.id },
        })
        left.push({
          userId: user.id,
          status: 'skipped',
          reason: 'disabled-user',
        })
        continue
      }
      reached.push(user.id)
    }
    if (notification.deviceId === undefined || reached.length === 0) return reached
    const seeing = new Set(await this.ports.usersWhoSeeDevice(notification.deviceId, reached))
    const out = reached.filter((id) => seeing.has(id))
    for (const id of reached) {
      if (!seeing.has(id))
        left.push({
          userId: id,
          status: 'skipped',
          reason: 'cannot-see-camera',
        })
    }
    if (out.length < reached.length) {
      this.ports.logger.info('bucket send narrowed to the people who can see the camera', {
        tags: { deviceId: notification.deviceId },
        meta: {
          bucketId: scopeId,
          reached: reached.length,
          kept: out.length,
        },
      })
    }
    return out
  }
}

/**
 * Who the push says it is from: the CATEGORY (planning#1042). A message with no category from a
 * system bucket is that bucket's own category; any other is a system message. A personal group
 * names itself as the subtitle, under the name this user gave it; a system bucket has no subtitle.
 */
export function identityOf(
  target: RecipientTarget,
  notification: Notification,
  state: BucketUserState | null,
  audienceImage?: BucketImage,
): BucketPushIdentity {
  const category = categoryForTarget(target, notification)
  if (isAudienceTarget(target)) {
    // An audience has no row, so no image of its own: it wears its category's bucket image.
    return {
      ...categoryPushIdentity(category, state?.customName ? { name: state.customName } : {}),
      ...(audienceImage === undefined ? {} : { image: audienceImage }),
    }
  }
  // The image of a bucket row is drawn in place of the category's glyph.
  const image = target.image === undefined ? {} : { image: target.image }
  if (target.system) {
    return {
      ...categoryPushIdentity(category, state?.customName ? { name: state.customName } : {}),
      ...image,
    }
  }
  return {
    ...categoryPushIdentity(category, { subtitle: state?.customName ?? target.name }),
    ...image,
  }
}

/** The key a send's mute, ledger and logs sit on: the group's id, or the category's id for an audience. */
function scopeIdOf(target: RecipientTarget, notification: Notification): string {
  if (!isAudienceTarget(target)) return target.id
  return NOTIFICATION_CATEGORY_SPECS[categoryForTarget(target, notification)].id
}

/** One person's outcome from the outcomes of their phones: any phone reached is `sent`. */
function outcomeOf(userId: string, phones: readonly GroupMemberOutcome[]): BucketRecipientOutcome {
  if (phones.some((m) => m.status === 'sent')) return { userId, status: 'sent' }
  const failure = phones.find((m) => m.status === 'failed')
  if (failure?.status === 'failed') return { userId, status: 'failed', reason: failure.error }
  if (phones.some((m) => m.status === 'skipped' && m.reason === 'recipient-muted')) {
    return { userId, status: 'muted' }
  }
  return { userId, status: 'skipped', reason: 'already-delivered' }
}
