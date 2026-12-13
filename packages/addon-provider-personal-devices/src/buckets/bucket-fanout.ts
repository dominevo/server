import {
  type BucketPerson,
  type BucketSendSummary,
  type GroupMemberOutcome,
  type IScopedLogger,
  type Notification,
  type NotificationBucket,
  type BucketUserState,
  bucketReaches,
  errMsg,
} from '@dominevo/types'
import { appTargetId } from '../notify/app-target-kind.js'
import type { PushSendResult } from '../push/personal-push-service.js'
import type { BucketPushIdentity } from '../push/push-payload.js'
import { BucketDeliveredLedger, bucketNotificationKey } from './bucket-delivered-ledger.js'

export interface BucketFanoutUser {
  readonly id: string
  readonly isAdmin: boolean
}

export interface BucketFanoutPorts {
  readonly logger: IScopedLogger
  readonly now: () => number
  /** Every user of the hub. A read that fails fails the send, so the outbox retries it. */
  users(): Promise<readonly BucketFanoutUser[]>
  /** Which of `userIds` may open the camera (`auth.usersWhoSeeDevice`). */
  usersWhoSeeDevice(deviceId: number, userIds: readonly string[]): Promise<readonly string[]>
  /** The device ids of a user's registered phones. */
  phonesOf(userId: string): Promise<readonly number[]>
  stateOf(bucketId: string, userId: string): Promise<BucketUserState | null>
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
    bucket: NotificationBucket,
    notification: Notification,
  ): Promise<BucketDeliveryReport> {
    const { logger } = this.ports
    const key = bucketNotificationKey(notification)
    let recipients: readonly string[]
    try {
      recipients = await this.recipientsOf(bucket, notification)
    } catch (err: unknown) {
      logger.warn('bucket send failed: the recipients could not be resolved', {
        meta: { bucketId: bucket.id, error: errMsg(err) },
      })
      return {
        success: false,
        error: `the recipients of the bucket could not be resolved: ${errMsg(err)}`,
        members: [],
        summary: { sent: 0, failed: 0, muted: 0, skipped: 0 },
      }
    }
    const members: GroupMemberOutcome[] = []
    let skipped = 0
    const work: Promise<void>[] = []
    for (const userId of recipients) {
      const phones = await this.ports.phonesOf(userId)
      if (phones.length === 0) {
        skipped += 1
        continue
      }
      const state = await this.ports.stateOf(bucket.id, userId)
      for (const deviceId of phones) {
        const targetId = appTargetId(deviceId)
        if (state?.muted === true) {
          logger.info('bucket send skipped: the recipient muted the bucket', {
            tags: { deviceId },
            meta: { bucketId: bucket.id, userId },
          })
          members.push({ targetId, status: 'skipped', reason: 'recipient-muted' })
          continue
        }
        if (this.ledger.was(bucket.id, key, deviceId)) {
          members.push({ targetId, status: 'skipped', reason: 'already-delivered' })
          continue
        }
        const identity: BucketPushIdentity = {
          id: bucket.id,
          name: state?.customName ?? bucket.name,
          glyph: bucket.glyph,
          color: bucket.color,
        }
        work.push(this.pushTo(bucket, key, deviceId, notification, identity, members))
      }
    }
    await Promise.all(work)
    const sent = members.filter((m) => m.status === 'sent').length
    const failed = members.filter((m) => m.status === 'failed')
    const muted = members.filter(
      (m) => m.status === 'skipped' && m.reason === 'recipient-muted',
    ).length
    if (sent + failed.length + muted === 0) {
      logger.info('bucket send reached no phone: no recipient has a registered phone', {
        meta: { bucketId: bucket.id, recipients: recipients.length },
      })
    }
    const summary: BucketSendSummary = { sent, failed: failed.length, muted, skipped }
    if (failed.length === 0) return { success: true, members, summary }
    return {
      success: false,
      error: `bucket delivery failed for ${failed.length} phone(s): ${failed
        .map((m) => (m.status === 'failed' ? `${m.targetId}: ${m.error}` : ''))
        .join('; ')}`,
      members,
      summary,
    }
  }

  private async pushTo(
    bucket: NotificationBucket,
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
        this.ledger.mark(bucket.id, key, deviceId)
        members.push({ targetId, status: 'sent' })
      } else {
        members.push({ targetId, status: 'failed', error: failure })
      }
    } catch (err: unknown) {
      this.ports.logger.warn('bucket push threw', {
        tags: { deviceId },
        meta: { bucketId: bucket.id, error: errMsg(err) },
      })
      members.push({ targetId, status: 'failed', error: errMsg(err) })
    }
  }

  /** Who the bucket reaches, narrowed to who may see the camera. Throws when either read fails. */
  private async recipientsOf(
    bucket: NotificationBucket,
    notification: Notification,
  ): Promise<readonly string[]> {
    const reached: string[] = []
    for (const user of await this.ports.users()) {
      const person: BucketPerson = { userId: user.id, isAdmin: user.isAdmin }
      if (bucketReaches(bucket, person)) reached.push(user.id)
    }
    if (notification.deviceId === undefined || reached.length === 0) return reached
    const seeing = new Set(await this.ports.usersWhoSeeDevice(notification.deviceId, reached))
    const out = reached.filter((id) => seeing.has(id))
    if (out.length < reached.length) {
      this.ports.logger.info('bucket send narrowed to the people who can see the camera', {
        tags: { deviceId: notification.deviceId },
        meta: { bucketId: bucket.id, reached: reached.length, kept: out.length },
      })
    }
    return out
  }
}
