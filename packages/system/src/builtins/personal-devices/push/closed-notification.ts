/**
 * What a phone shows while a notification is closed (planning#1607). A phone that draws the content
 * gets the few closed lines the hub made for it; one that draws nothing keeps the whole text.
 */
import type { CanonicalNotification } from './push-payload.js'

/** The platforms whose app draws a notification's `content`. */
const DRAWS_CONTENT: ReadonlySet<string> = new Set(['ios'])

export function closedNotificationOf(
  notification: CanonicalNotification,
  platform: string,
): CanonicalNotification {
  const { closed, content } = notification
  if (closed === undefined || content === undefined || !DRAWS_CONTENT.has(platform)) {
    return notification
  }
  return {
    ...notification,
    ...(closed.title === undefined ? {} : { title: closed.title }),
    body: closed.body,
  }
}
