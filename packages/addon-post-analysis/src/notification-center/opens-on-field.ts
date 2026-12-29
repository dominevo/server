/**
 * What the opened notification shows first, as it is SENT (planning#1715). The row carries the
 * choice of its destination (`NcOutboxTargetSettings.opensOn`); it leaves the hub only when this
 * notification has what it names. A choice that cannot be honoured is left out and named on the
 * delivery line: the notification opens on its first attachment. Nothing here waits, reads a
 * camera or wakes one.
 */
import type { NotificationOpensOn } from '@dominevo/types'
import type { NcNotificationAttachment } from './dispatcher.js'
import type { NcOutboxEntry } from './outbox.js'

export interface OpensOnFacts {
  readonly entry: Pick<NcOutboxEntry, 'recordKind' | 'deviceId' | 'payload'>
  /** False too for a device nobody describes (`isCameraIdentity`). */
  readonly isCamera: (deviceId: number) => boolean
  /** What the app is handed: its own list, or for a group the lists of its phones. */
  readonly attachments: readonly Pick<NcNotificationAttachment, 'mediaType'>[]
  /** The push names a review to open. */
  readonly hasReview: boolean
}

export interface OpensOnField {
  readonly opensOn?: NotificationOpensOn
}

export function opensOnField(facts: OpensOnFacts): OpensOnField {
  const chosen = facts.entry.payload.targetSettings?.opensOn
  return chosen !== undefined && hasWhatItNames(chosen, facts) ? { opensOn: chosen } : {}
}

function hasWhatItNames(chosen: NotificationOpensOn, facts: OpensOnFacts): boolean {
  switch (chosen) {
    case 'live':
      return isAboutOneCamera(facts)
    case 'clip':
      return facts.attachments.some(({ mediaType }) => mediaType === 'video' || mediaType === 'gif')
    case 'debug':
      return facts.hasReview
  }
}

/**
 * Opening on the live view needs its reference in the push, whether or not the rule sends the live
 * link: the choice alone is enough. `liveGrant` is the target's: one that shows no live view is asked for none.
 */
export function bringsLiveToOpen(
  facts: Pick<OpensOnFacts, 'entry' | 'isCamera'>,
  target: { readonly liveGrant?: boolean },
): boolean {
  return (
    facts.entry.payload.targetSettings?.opensOn === 'live' &&
    target.liveGrant === true &&
    isAboutOneCamera(facts)
  )
}

/** A summary of several cameras is only FILED under the first one: it has no camera to open. */
function isAboutOneCamera({ entry, isCamera }: Pick<OpensOnFacts, 'entry' | 'isCamera'>): boolean {
  if (entry.recordKind === 'ai-summary') return false
  return isCamera(entry.deviceId)
}
