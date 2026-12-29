/**
 * The entries one app notification may carry (D1321): the pictures and footage, the live views and
 * the controls reference together. The phone reads the first eight and no more, so past them the
 * hub chooses what goes: the live view of the second camera first (the app reaches that camera from
 * the first), then the pictures from the last one. A set of cameras that has no room is sent as its
 * mosaic before this point (`recipient-room.ts`). The first picture, footage, the first live view
 * and the controls are never given up.
 */
import type { NcNotificationAttachment } from './dispatcher.js'

export const APP_ENTRIES_MAX = 8

export interface CappedAppEntries {
  readonly entries: readonly NcNotificationAttachment[]
  readonly liveDropped: number
  readonly picturesDropped: number
}

export function cappedAppEntries(entries: readonly NcNotificationAttachment[]): CappedAppEntries {
  const over = entries.length - APP_ENTRIES_MAX
  if (over <= 0) return { entries, liveDropped: 0, picturesDropped: 0 }
  const later = (mediaType: NcNotificationAttachment['mediaType'], most: number) =>
    most <= 0
      ? []
      : entries
          .filter((a) => a.mediaType === mediaType)
          .slice(1)
          .slice(-most)
  const live = later('live-grant', over)
  const pictures = later('image', over - live.length)
  const out = new Set([...live, ...pictures])
  return {
    entries: entries.filter((a) => !out.has(a)),
    liveDropped: live.length,
    picturesDropped: pictures.length,
  }
}
