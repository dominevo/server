import { createHash } from 'node:crypto'
import { NOTIFICATION_META_DELIVERY_ID, type Notification } from '@dominevo/types'

const SEP = '\u0000'

/** How long a delivered phone is remembered: longer than any outbox retry horizon. */
export const BUCKET_DELIVERED_TTL_MS: number = 30 * 60_000
/** The most entries kept; the oldest go first. */
export const BUCKET_DELIVERED_MAX_ENTRIES = 5000

/**
 * What a retry of one send is recognised by. The outbox stamps `metadata.deliveryId` on a row, so a
 * retry of that row is the same notification whatever its re-rendered text; without one the key is a
 * hash of what identifies the content (event or tag, rule, title, body, camera).
 */
export function bucketNotificationKey(notification: Notification): string {
  const delivery = notification.metadata?.[NOTIFICATION_META_DELIVERY_ID]
  if (typeof delivery === 'string' && delivery !== '') return `delivery${SEP}${delivery}`
  const rule = notification.metadata?.['ruleId']
  const ruleId = typeof rule === 'string' || typeof rule === 'number' ? String(rule) : ''
  const hash = createHash('sha256')
    .update(
      [
        notification.eventId ?? notification.tag ?? '',
        ruleId,
        notification.title ?? '',
        notification.body,
        String(notification.deviceId ?? ''),
      ].join(SEP),
    )
    .digest('hex')
  return `content${SEP}${hash}`
}

/**
 * The phones a bucket send already reached, keyed by (bucket, notification, phone), in memory:
 * an outbox retry of a send re-sends only the phones that failed. A restart forgets it, which costs
 * one duplicate at worst, never a lost notification.
 */
export class BucketDeliveredLedger {
  private readonly delivered = new Map<string, number>()

  constructor(private readonly now: () => number) {}

  was(bucketId: string, notificationKey: string, deviceId: number): boolean {
    this.sweep()
    return this.delivered.has(this.keyOf(bucketId, notificationKey, deviceId))
  }

  mark(bucketId: string, notificationKey: string, deviceId: number): void {
    const key = this.keyOf(bucketId, notificationKey, deviceId)
    this.delivered.delete(key)
    this.delivered.set(key, this.now())
    while (this.delivered.size > BUCKET_DELIVERED_MAX_ENTRIES) {
      const oldest = this.delivered.keys().next()
      if (oldest.done === true) break
      this.delivered.delete(oldest.value)
    }
  }

  private keyOf(bucketId: string, notificationKey: string, deviceId: number): string {
    return [bucketId, notificationKey, String(deviceId)].join(SEP)
  }

  private sweep(): void {
    const cutoff = this.now() - BUCKET_DELIVERED_TTL_MS
    for (const [key, at] of this.delivered) {
      if (at >= cutoff) break
      this.delivered.delete(key)
    }
  }
}
