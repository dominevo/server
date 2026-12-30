/**
 * What a phone shows while a notification is closed (planning#1607). An app that draws the whole
 * content gets the few closed lines the hub made of it. Any other keeps the whole text: one that
 * draws nothing, one that draws only the first page, and one whose version is not known.
 *
 * A picture that stands in for the content (`undrawn`, planning#1629) goes only to those others.
 */
import { type NotifiedApp, reachesVersion } from './notified-app.js'
import type { CanonicalNotification } from './push-payload.js'

/**
 * The first app version of each platform that draws ALL of a content; a platform that is not here
 * draws none. The iPhone app has the content area since 0.1.214, but turns the pages of a list only
 * since 0.1.222: before, the rows past the first page are nowhere but in the text.
 */
const DRAWS_WHOLE_CONTENT_SINCE: ReadonlyMap<string, string> = new Map([['ios', '0.1.222']])

function withoutUndrawn(notification: CanonicalNotification): CanonicalNotification {
  const { attachments, ...rest } = notification
  const left = attachments?.filter(({ undrawn }) => undrawn !== true)
  if (left === undefined || left.length === attachments?.length) return notification
  return left.length === 0 ? rest : { ...rest, attachments: left }
}

export function closedNotificationOf(
  notification: CanonicalNotification,
  app: NotifiedApp,
): CanonicalNotification {
  const { closed, ...whole } = notification
  if (whole.content === undefined || !reachesVersion(DRAWS_WHOLE_CONTENT_SINCE, app)) return whole
  // Without `closed` the push does not say either that its text may be left out.
  if (closed === undefined) return withoutUndrawn(whole)
  return {
    ...withoutUndrawn(notification),
    ...(closed.title === undefined ? {} : { title: closed.title }),
    body: closed.body,
  }
}
