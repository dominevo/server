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
  /** `undefined` = nobody describes the device: not known to be a camera. */
  readonly isCamera: (deviceId: number) => boolean | undefined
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

/** A summary of several cameras is only FILED under the first one: it has no camera to open. */
function isAboutOneCamera({ entry, isCamera }: OpensOnFacts): boolean {
  if (entry.recordKind === 'ai-summary') return false
  return isCamera(entry.deviceId) === true
}
