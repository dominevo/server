/**
 * Where the debug still goes (planning#1499): the scene with every box, every zone and the
 * subject's path, sent to a `debugTools` target that is not the app (the app draws its own bar).
 *
 * A notifier whose KIND takes several pictures keeps the rule's own picture first and gets the
 * still second; one that takes a single picture gets the still in its place. The kind's descriptor
 * decides, never a list of names; a kind the catalogue did not answer for is treated as one picture.
 * Inside a group the choice is made per member, from the member's own kind.
 */
import type { NcNotificationAttachment, NcTargetRef } from './dispatcher.js'
import type { NcImageFallbackReason } from './notification-image.js'
import { takesSeveralImages } from './recipient-room.js'

export type DebugStillPlace = 'second' | 'instead'

/** Null = this target gets no debug still: it is an app, which draws the review itself. */
export function debugStillPlace(target: NcTargetRef): DebugStillPlace | null {
  if (target.liveGrant === true) return null
  return takesSeveralImages(target) ? 'second' : 'instead'
}

/** A still that shows nothing the rule's own picture does not: never sent beside it. */
export function isUndrawn(reason: NcImageFallbackReason | undefined): boolean {
  return (
    reason === 'render-failed' || reason === 'annotated-source' || reason === 'composite-source'
  )
}

const FOOTAGE: ReadonlySet<string> = new Set(['gif', 'video', 'audio'])

/** The attachments of one recipient with the debug still placed among them. */
export function placeDebugStill(
  attachments: readonly NcNotificationAttachment[],
  still: NcNotificationAttachment,
  place: DebugStillPlace,
): readonly NcNotificationAttachment[] {
  if (place === 'instead') {
    return [
      still,
      ...attachments.filter((a) => a.mediaType !== 'image' && !FOOTAGE.has(a.mediaType)),
    ]
  }
  const image = attachments.findIndex((a) => a.mediaType === 'image')
  // A rule that ships only a gif or a clip keeps that one first.
  const lead =
    image >= 0
      ? image
      : attachments.findIndex((a) => a.mediaType === 'gif' || a.mediaType === 'video')
  return [...attachments.slice(0, lead + 1), still, ...attachments.slice(lead + 1)]
}
