import {
  type Attachment,
  NOTIFICATION_META_DELIVERY_ID,
  type GroupMessage,
  type Notification,
} from '@dominevo/types'

/**
 * An external post (`notification-groups.post`) as a notification. A post from outside is a
 * detection-class message, never a system one: it has no rule and no camera.
 */
export function groupPostNotification(
  message: GroupMessage,
  deliveryId: string,
  image?: Attachment,
): Notification {
  return {
    category: 'detections',
    ...(message.title === undefined ? {} : { title: message.title }),
    body: message.body,
    format: 'text',
    priority: message.priority ?? 3,
    ...(message.clickUrl === undefined ? {} : { clickUrl: message.clickUrl }),
    ...(image === undefined ? {} : { attachments: [image] }),
    // One id per external post: two identical posts are two notifications, never a retry.
    metadata: { [NOTIFICATION_META_DELIVERY_ID]: deliveryId },
  }
}
