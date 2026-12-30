/**
 * What a phone does with a GIF, clip or sound that is still being made when its message is ready
 * (D1334): a doorbell is told in two seconds, the GIF of it needs footage from after the press.
 */
import type { TargetLateMedia } from '@dominevo/types'
import { type NotifiedApp, reachesVersion } from './notified-app.js'
import type { CanonicalNotification } from './push-payload.js'

/**
 * The first app version of each platform that asks again for a `GIF_PENDING` or `IMAGE_PENDING`
 * entry until its body is there. Empty: no released app does.
 */
export const ASKS_FOR_PENDING_MEDIA_SINCE: ReadonlyMap<string, string> = new Map()

/**
 * The platforms whose message leaves at once WITHOUT what is still being made, at any version: the
 * notification shows the still, and the app's own history has the GIF when it is ready.
 */
const LEAVES_WITHOUT_LATE_MEDIA: ReadonlySet<string> = new Set(['android'])

/** `undefined`: the one message waits, as for every destination that is not a phone of ours. */
export function lateMediaOf(
  app: NotifiedApp,
  since: ReadonlyMap<string, string> = ASKS_FOR_PENDING_MEDIA_SINCE,
): TargetLateMedia | undefined {
  if (reachesVersion(since, app)) return 'pending'
  return LEAVES_WITHOUT_LATE_MEDIA.has(app.platform) ? 'left-out' : undefined
}

/** The notification without the entries this app would not know how to ask for. */
export function withoutUnaskedPending(
  notification: CanonicalNotification,
  app: NotifiedApp,
  since?: ReadonlyMap<string, string>,
): CanonicalNotification {
  const { attachments, ...rest } = notification
  if (attachments?.some(({ pending }) => pending === true) !== true) return notification
  if (lateMediaOf(app, since) === 'pending') return notification
  const left = attachments.filter(({ pending }) => pending !== true)
  return left.length === 0 ? rest : { ...rest, attachments: left }
}
