import {
  NOTIFICATION_META_DELIVERY_ID,
  type BucketMessage,
  type Notification,
  type NotificationBucket,
  type RecipientTarget,
  legacySystemBucketRoute,
} from '@dominevo/types'

/** What an external post to a bucket delivers: the target it reaches and the notification it is. */
export interface ExternalPost {
  readonly target: RecipientTarget
  readonly notification: Notification
}

/**
 * An external post (`sendMessage`) as a notification. A system bucket row stands for an audience and
 * a category (planning#1042); a person's own group has neither, and a message someone sent to it is
 * a detection-class message, never a system one.
 */
export function externalPostOf(
  bucket: NotificationBucket,
  message: BucketMessage,
  deliveryId: string,
): ExternalPost {
  const route = legacySystemBucketRoute(bucket.id)
  return {
    target: route === null ? bucket : { audience: route.audience },
    notification: {
      category: route === null ? 'detections' : route.category,
      ...(message.title === undefined ? {} : { title: message.title }),
      body: message.body,
      format: 'text',
      priority: message.priority ?? 3,
      ...(message.clickUrl === undefined ? {} : { clickUrl: message.clickUrl }),
      // One id per external post: two identical posts are two notifications, never a retry.
      metadata: { [NOTIFICATION_META_DELIVERY_ID]: deliveryId },
    },
  }
}
