/**
 * What ONE recipient is shown of a notification about several cameras (D1321).
 *
 * A device linked to several cameras, and an alarm several cameras saw, have two views: one picture
 * per camera, or one picture composed of them all. The rule may say which; a rule that says nothing
 * follows the notification centre's setting. Either way one picture per camera only reaches a
 * recipient whose notifier takes several: one that takes a single picture would be shown the first
 * camera alone, so it gets the composed one. So does one with room for some of the cameras and not
 * for all (`recipient-room.ts`): no camera is left out. Unknown is treated as one picture.
 *
 * The choice is made when the notification is SENT, because only then is the recipient known, and a
 * group may hold both sorts: the group carries one picture per camera and the members that get the
 * composed one have a list of their own. The composed picture is read, and so composed, only when somebody needs it.
 *
 * Summaries, digests and a grouped detection keep their mosaic: they are not in here.
 */
import type { IScopedLogger, NcLinkedCameraMode } from '@dominevo/types'
import {
  type NcAlarmCameraTile,
  alarmCameraCount,
  alarmCameraTiles,
} from './alarm/alarm-camera-tiles.js'
import type { NcTargetRef } from './dispatcher.js'
import { groupedTileMembers } from './grouped/grouped-mosaic.js'
import { readOutboxGroup } from './grouped/grouped-payload.js'
import type { NcLinkedMedia } from './linked-camera-media.js'
import type { NcOutboxEntry } from './outbox.js'
import { entriesBesideCameras, takesSeveralImages } from './recipient-room.js'

/** The members of a group that get the composed picture, and the row their picture is read from. */
export interface NcSinglePictureMembers {
  readonly entry: NcOutboxEntry
  readonly memberIds: readonly string[]
}

export interface NcRecipientPictures {
  /** The row as this delivery shows it. */
  readonly entry: NcOutboxEntry
  /** An alarm shown as one picture per camera: where each camera's picture may be. */
  readonly alarmTiles?: readonly NcAlarmCameraTile[]
  readonly singles?: NcSinglePictureMembers
}

export interface NcRecipientPicturesHost {
  readonly logger: IScopedLogger
  /** The centre's setting, for a rule that stored no choice. */
  readonly defaultMode: () => NcLinkedCameraMode
  readonly resolveTarget: (targetId: string) => Promise<NcTargetRef | null>
}

/** The row with the composed picture as its still. */
function mosaicView(entry: NcOutboxEntry, media: NcLinkedMedia): NcOutboxEntry {
  const { extraStills: _perCamera, ...subject } = entry.payload.subject
  return {
    ...entry,
    payload: { ...entry.payload, subject: { ...subject, trackId: media.mosaicOwnerId } },
  }
}

/** The row that shows a linked set as its composed picture; null when it carries no set. */
export function mosaicRowOf(entry: NcOutboxEntry): NcOutboxEntry | null {
  const media = entry.payload.subject.linkedMedia
  return media === undefined ? null : mosaicView(entry, media)
}

/** The row with the first camera's photograph as its still and the others after it. */
function eachView(entry: NcOutboxEntry, media: NcLinkedMedia): NcOutboxEntry {
  const [first, ...others] = media.cameras
  if (first === undefined) return entry
  return {
    ...entry,
    payload: {
      ...entry.payload,
      subject: { ...entry.payload.subject, trackId: first.ownerId, extraStills: others },
    },
  }
}

interface Views {
  readonly each: Pick<NcRecipientPictures, 'entry' | 'alarmTiles'>
  readonly mosaic: NcOutboxEntry
  /** How many cameras the first view shows. */
  readonly cameras: number
}

/** Both views of a row, or null when there is only one: a single camera, no picture, a digest. */
function viewsOf(entry: NcOutboxEntry): Views | null {
  const { payload } = entry
  if (payload.media === 'none') return null
  const alarm = payload.subject.systemEvent
  if (groupedTileMembers(readOutboxGroup(payload.group)) !== null) {
    // A grouped detection is one message about one camera's subjects: its mosaic stays (D692).
    if (alarm?.alarmSource === undefined) return null
    const alarmTiles = alarmCameraTiles(alarm)
    const cameras = alarmCameraCount(alarmTiles)
    return cameras < 2 ? null : { each: { entry, alarmTiles }, mosaic: entry, cameras }
  }
  const linked = payload.subject.linkedMedia
  if (linked === undefined || linked.cameras.length < 2) return null
  return {
    each: { entry: eachView(entry, linked) },
    mosaic: mosaicView(entry, linked),
    cameras: linked.cameras.length,
  }
}

export async function recipientPictures(
  host: NcRecipientPicturesHost,
  entry: NcOutboxEntry,
  target: NcTargetRef,
): Promise<NcRecipientPictures> {
  const views = viewsOf(entry)
  if (views === null) return { entry }
  const mosaic: NcRecipientPictures = { entry: views.mosaic }
  if ((entry.payload.mediaLinkedCameras ?? host.defaultMode()) === 'mosaic') return mosaic
  if (target.memberIds === undefined) {
    return takesEvery(host, entry, target, views.cameras) ? views.each : mosaic
  }
  const members = await Promise.all(
    target.memberIds.map((id) => memberView(host, entry, id, views.cameras)),
  )
  if (!members.includes('each')) return mosaic
  const memberIds = target.memberIds.filter((_, i) => members[i] === 'mosaic')
  return {
    ...views.each,
    ...(memberIds.length > 0 ? { singles: { entry: views.mosaic, memberIds } } : {}),
  }
}

/** Whether a recipient's notifier takes one picture of every camera beside what else is sent. */
function takesEvery(
  host: NcRecipientPicturesHost,
  entry: NcOutboxEntry,
  target: NcTargetRef,
  cameras: number,
): boolean {
  const room = target.attachmentRoom
  if (room === undefined || !takesSeveralImages(target)) return false
  const others = entriesBesideCameras(entry, target, room)
  if (cameras + others <= room.max) return true
  host.logger.info('the mosaic is sent: the notifier has no room for one picture per camera', {
    tags: { deviceId: entry.deviceId },
    meta: { ruleId: entry.ruleId, targetId: target.id, cameras, others, max: room.max },
  })
  return false
}

/** What one member is shown; a member that is gone or switched off gets nothing and counts for nothing. */
async function memberView(
  host: NcRecipientPicturesHost,
  entry: NcOutboxEntry,
  memberId: string,
  cameras: number,
): Promise<'each' | 'mosaic' | 'none'> {
  try {
    const member = await host.resolveTarget(memberId)
    if (member === null || !member.enabled) return 'none'
    return takesEvery(host, entry, member, cameras) ? 'each' : 'mosaic'
  } catch {
    // Unknown is one picture: the composed one is right for every notifier. The live-view and
    // app-media passes read the same member and name the failure.
    return 'mosaic'
  }
}
