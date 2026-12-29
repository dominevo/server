/**
 * The attachment lists of a group's members.
 *
 * A member's entry holds media, references (its live view and controls), or both. Media REPLACE the
 * group's own list for that member (the mosaic of one that has no room for a picture per camera,
 * D1321); references alone leave the group's media to it.
 */
import type { NcNotificationAttachment } from './dispatcher.js'

export type NcMemberLists = Readonly<Record<string, readonly NcNotificationAttachment[]>>

interface NcMemberList {
  /** The member's own media, or the group's when it has none of its own. */
  readonly media: readonly NcNotificationAttachment[]
  readonly references: readonly NcNotificationAttachment[]
}

const isReference = (attachment: NcNotificationAttachment): boolean =>
  attachment.mediaType === 'live-grant' || attachment.mediaType === 'controls-grant'

/** Both maps in one: a member in both has its media first, then its references. */
export function joinedMemberLists(
  media: NcMemberLists,
  references: NcMemberLists = {},
): NcMemberLists {
  const ids = [...new Set([...Object.keys(media), ...Object.keys(references)])]
  return Object.fromEntries(
    ids.map((id) => [id, [...(media[id] ?? []), ...(references[id] ?? [])]] as const),
  )
}

export function memberListOf(
  own: readonly NcNotificationAttachment[] | undefined,
  group: readonly NcNotificationAttachment[] | undefined,
): NcMemberList {
  const media = (own ?? []).filter((a) => !isReference(a))
  return {
    media: media.length > 0 ? media : (group ?? []),
    references: (own ?? []).filter(isReference),
  }
}
