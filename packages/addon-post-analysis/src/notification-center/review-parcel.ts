/**
 * The box a delivered parcel is reviewed on (planning#1650).
 *
 * A parcel often has no track on the picture: it is promoted from a look at a still scene, and the
 * scene comparison (D931) never makes one. What is known is the box the row froze, true for a frame
 * near enough to the delivery (`parcelFrameInBound`). When its track IS on that frame, the track's
 * box and score are the ones of that very instant, and they win.
 *
 * Pure: the caller reads the tracks and logs the refusal.
 */
import { type NcTrackAtInstant, parcelFrameInBound } from './notification-image.js'
import type { NcOutboxPayload } from './outbox.js'

export type ParcelReview =
  | { readonly ok: true; readonly tracks: readonly NcTrackAtInstant[] }
  | {
      readonly ok: false
      readonly reason: 'parcel-box-unknown' | 'parcel-frame-too-far'
      /** The frame's instant minus the delivery's. Only with `parcel-frame-too-far`. */
      readonly offsetMs?: number
    }

/** The boxes of a delivered parcel's picture, its own among them, or why it has none. */
export function parcelReviewAt(
  subject: NcOutboxPayload['subject'],
  subjectTrackId: string,
  frameAt: number,
  tracks: readonly NcTrackAtInstant[],
): ParcelReview {
  if (tracks.some((t) => t.trackId === subjectTrackId)) return { ok: true, tracks }
  if (subject.bbox === undefined) return { ok: false, reason: 'parcel-box-unknown' }
  const offsetMs = frameAt - subject.timestamp
  if (!parcelFrameInBound(offsetMs)) return { ok: false, reason: 'parcel-frame-too-far', offsetMs }
  // The row's own `confidence` is 1 when nothing scored the parcel: only a measured score is shown.
  const score = subject.packageDebug?.seen?.score
  const own: NcTrackAtInstant = {
    trackId: subjectTrackId,
    className: subject.className,
    bbox: subject.bbox,
    ...(score === undefined ? {} : { confidence: score }),
  }
  return { ok: true, tracks: [own, ...tracks] }
}
