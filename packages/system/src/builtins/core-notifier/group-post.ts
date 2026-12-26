import {
  type Attachment,
  type CarriedBlocks,
  closedNotificationText,
  decideOpenTarget,
  NOTIFICATION_META_DELIVERY_ID,
  type GroupMessage,
  type Notification,
  type NotificationClosedLines,
} from '@dominevo/types'

/**
 * An external post (`notification-groups.post`) as a notification. A post from outside is a
 * detection-class message, never a system one: it has no rule and no camera.
 */
export function groupPostNotification(
  message: GroupMessage,
  deliveryId: string,
  image?: Attachment,
  /** Set when the hub worded the body from the post's blocks. */
  closed?: NotificationClosedLines,
  /** The post's blocks, for the members that say them in their own format. */
  blocks?: CarriedBlocks,
): Notification {
  // A group message has no hub destination of its own (the notifications app is not an `apps.listApps`
  // id): only a supplied link opens, as a url (planning#1441).
  const open = decideOpenTarget({
    ...(message.clickUrl === undefined ? {} : { authoredUrl: message.clickUrl }),
    subject: { kind: 'none' },
  })
  return {
    category: 'detections',
    ...(message.title === undefined ? {} : { title: message.title }),
    body: message.body,
    ...(closed === undefined ? {} : { closed: closedNotificationText(message.title, closed) }),
    ...(blocks === undefined ? {} : { blocks }),
    format: 'text',
    priority: message.priority ?? 3,
    ...(message.clickUrl === undefined ? {} : { clickUrl: message.clickUrl }),
    ...(open === undefined ? {} : { open }),
    ...(image === undefined ? {} : { attachments: [image] }),
    // One id per external post: two identical posts are two notifications, never a retry.
    metadata: { [NOTIFICATION_META_DELIVERY_ID]: deliveryId },
  }
}
