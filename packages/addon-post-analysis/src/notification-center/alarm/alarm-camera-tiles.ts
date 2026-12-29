/**
 * An alarm incident as ONE PICTURE PER CAMERA (D1321), for a recipient that takes several.
 *
 * The incident is the matches that pressed the panel, source first (D705). Each match shows one
 * camera, or every camera linked to its sensor; a camera two matches share is one picture. For a
 * camera there may be several places to find that picture (the photograph taken at the trigger, a
 * marker track's own frame): the first that landed is the one shown.
 *
 * A recipient that takes one picture gets the incident's mosaic instead (`alarm-incident-group.ts`).
 */
import type { NcGroupedTileStill } from '../grouped/grouped-mosaic.js'
import type { NcOutboxGroupMemberV2 } from '../grouped/grouped-payload.js'
import { isLinkedStillId } from '../linked-stills.js'
import type { NcLinkedCameraStill } from '../outbox.js'
import type { NcRuleFireRef } from '../rule-engine.js'
import { type NcAlarmIncidentSubject, alarmMemberOf } from './alarm-incident-group.js'

/** The most cameras one alarm shows: what the notifier with the most room takes. */
export const NC_ALARM_CAMERA_PICTURES_MAX = 10

/** One place a camera's picture may be read from. */
export interface NcAlarmCameraTile {
  readonly cameraId: number
  readonly member: NcOutboxGroupMemberV2
}

/** Every place ONE match may have a picture, its first camera first. */
function tilesOfMatch(ref: NcRuleFireRef): readonly NcAlarmCameraTile[] {
  const linked: readonly NcLinkedCameraStill[] = ref.linkedMedia?.cameras ?? []
  // The match's own owner: a detection's track, or a marker's frame beside a linked set. With a
  // linked set at hand its mosaic is no camera's picture and is never one of these.
  const own =
    ref.trackId === undefined || (linked.length > 0 && isLinkedStillId(ref.trackId))
      ? []
      : [
          {
            cameraId: ref.deviceId,
            member: { ...alarmMemberOf(ref, ref.trackId), eventDeviceId: ref.deviceId },
          },
        ]
  const photographs = [...linked, ...(linked.length > 0 ? [] : (ref.extraStills ?? []))].map(
    ({ ownerId, cameraId }) => ({
      cameraId,
      member: {
        trackId: ownerId,
        className: alarmMemberOf(ref, ownerId).className,
        eventDeviceId: cameraId,
        triggerAt: ref.timestamp,
      },
    }),
  )
  return linked.length > 0 ? [...photographs, ...own] : [...own, ...photographs]
}

/** The incident's cameras in order, source first, each place once; empty when it names no source. */
export function alarmCameraTiles(
  systemEvent: NcAlarmIncidentSubject | undefined,
): readonly NcAlarmCameraTile[] {
  const source = systemEvent?.alarmSource
  if (source === undefined) return []
  const seen = new Set<string>()
  const cameras = new Set<number>()
  const tiles: NcAlarmCameraTile[] = []
  for (const tile of [source, ...(systemEvent?.alarmFollowers ?? [])].flatMap(tilesOfMatch)) {
    if (seen.has(tile.member.trackId)) continue
    if (!cameras.has(tile.cameraId) && cameras.size >= NC_ALARM_CAMERA_PICTURES_MAX) continue
    seen.add(tile.member.trackId)
    cameras.add(tile.cameraId)
    tiles.push(tile)
  }
  return tiles
}

/** How many different cameras the places name. */
export function alarmCameraCount(tiles: readonly NcAlarmCameraTile[]): number {
  return new Set(tiles.map((tile) => tile.cameraId)).size
}

export interface NcAlarmCameraStill {
  readonly cameraId: number
  readonly still: NcGroupedTileStill
}

export interface NcAlarmCameraPictures {
  readonly pictures: readonly NcAlarmCameraStill[]
  /** The cameras none of whose places held a picture. */
  readonly missing: readonly number[]
}

/** One landed picture per camera, in the incident's order. */
export function alarmPicturesPerCamera(
  tiles: readonly NcAlarmCameraTile[],
  stills: readonly NcGroupedTileStill[],
): NcAlarmCameraPictures {
  const cameras = [...new Set(tiles.map((tile) => tile.cameraId))]
  const pictures = cameras.flatMap((cameraId) => {
    const own = tiles.filter((tile) => tile.cameraId === cameraId)
    const still = own.flatMap(
      (tile) => stills.find((s) => s.trackId === tile.member.trackId) ?? [],
    )[0]
    return still === undefined ? [] : [{ cameraId, still }]
  })
  const shown = new Set(pictures.map((p) => p.cameraId))
  return { pictures, missing: cameras.filter((id) => !shown.has(id)) }
}
