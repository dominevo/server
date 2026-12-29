/**
 * Whether a recipient has room for one picture of EVERY camera (D1321).
 *
 * A notifier's kind declares how many attachments one notification carries. The pictures share that
 * room with whatever else the notification carries, and what does not fit is cut from the end, which
 * would be a camera: a recipient without room for them all gets the mosaic, which shows them all.
 *
 * It is decided before any media is read, so the other entries are the ones the row ASKS for; one
 * that turns out missing leaves room unused, it never costs a camera. The app counts its references
 * too, but only its first live view: the second is given up before any picture (`app-entry-cap.ts`).
 */
import { type AttachmentMediaType, targetAttachmentAllows } from '@dominevo/types'
import { debugStillPlace } from './debug-still.js'
import type { NcTargetRef } from './dispatcher.js'
import type { NcOutboxEntry } from './outbox.js'

/** What one notification to a kind carries, as the kind declares it. */
export interface NcAttachmentRoom {
  readonly max: number
  readonly mediaTypes: readonly AttachmentMediaType[]
}

/** Whether one notification to this target can carry two pictures or more. Unknown is no. */
export function takesSeveralImages(target: NcTargetRef): boolean {
  const room = target.attachmentRoom
  return room !== undefined && room.mediaTypes.includes('image') && room.max >= 2
}

/** The live view and the controls, for a target that takes them: they share the app's entries. */
function referencesOf(entry: NcOutboxEntry, target: NcTargetRef): number {
  if (target.ownerUserId === undefined) return 0
  // Opening on the live view brings it along (`bringsLiveToOpen`). Whether the device is a camera is not asked:
  // the room kept for nothing costs a picture only past the limit.
  const { mediaLive, targetSettings } = entry.payload
  const live =
    target.liveGrant === true && (mediaLive === true || targetSettings?.opensOn === 'live')
  const controls =
    entry.payload.mediaDevices !== false && target.controlsGrant === true && entry.deviceId > 0
  return (live ? 1 : 0) + (controls ? 1 : 0)
}

/** The entries beside the cameras' pictures: footage, frozen files, the debug still, references. */
export function entriesBesideCameras(
  entry: NcOutboxEntry,
  target: NcTargetRef,
  room: NcAttachmentRoom,
): number {
  const { payload } = entry
  const files: readonly AttachmentMediaType[] = [
    ...(payload.mediaGif === true ? (['gif'] as const) : []),
    ...(payload.mediaClip === true ? (['video'] as const) : []),
    ...(payload.mediaAudio === true ? (['audio'] as const) : []),
    ...(payload.artifacts ?? []).map((artifact) => artifact.mediaType),
  ]
  const carried = files.filter(
    (type) =>
      room.mediaTypes.includes(type) &&
      targetAttachmentAllows(payload.targetSettings?.attachment, type),
  )
  const debugStill =
    payload.targetSettings?.debugTools === true && debugStillPlace(target) === 'second' ? 1 : 0
  return carried.length + debugStill + referencesOf(entry, target)
}
