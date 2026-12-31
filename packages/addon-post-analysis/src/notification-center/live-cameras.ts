/**
 * The cameras whose live view ONE recipient is offered (D1321).
 *
 * A device linked to several cameras offers one live view per camera, in the order the
 * notification shows them (the rule's primary camera first), up to the cluster's bound. A camera
 * its recipient may not see is left out here, before anything names it; the exchange asks again
 * when the view is opened. A device with one camera is untouched: no name, no access read.
 * A subject that is no camera and names no camera has no live view at all.
 */
import type { IScopedLogger, NcLiveOmittedReason } from '@dominevo/types'
import type { NcOutboxEntry } from './outbox.js'

export interface NcLiveCamera {
  readonly deviceId: number
  /** Set when the device has several cameras, so the app can offer them by name. */
  readonly name?: string
}

export type NcLiveCameras =
  | {
      readonly ok: true
      readonly cameras: readonly NcLiveCamera[]
      /** Who may see the cameras could not be read: this is no list to keep for the owner. */
      readonly unread?: true
    }
  | { readonly ok: false; readonly omitted: NcLiveOmittedReason }

export interface NcLiveCamerasDeps {
  readonly logger: IScopedLogger
  /** At most this many live views. */
  readonly most: number
  readonly nameOf: (deviceId: number) => Promise<string | null>
  /** Whether a device is a camera; `undefined` when the directory does not know it. */
  readonly isCamera: (deviceId: number) => boolean | undefined
  /** Absent on a wiring without accounts: nothing is left out here, the exchange still judges. */
  readonly usersWhoSeeDevice?: (
    deviceId: number,
    userIds: readonly string[],
  ) => Promise<readonly string[]>
}

export interface NcLiveRecipient {
  readonly targetId: string
  readonly ownerUserId: string
}

export async function liveCamerasOf(
  deps: NcLiveCamerasDeps,
  entry: NcOutboxEntry,
  recipient: NcLiveRecipient,
): Promise<NcLiveCameras> {
  const linked = [...new Set(entry.payload.subject.linkedCameraIds ?? [])]
  const asBefore: NcLiveCameras = { ok: true, cameras: [{ deviceId: entry.deviceId }] }
  if (linked.length < 2) {
    // Not knowing is not "no camera": only a directory that ANSWERED leaves the view out.
    return deps.isCamera(entry.deviceId) === false ? { ok: false, omitted: 'no-camera' } : asBefore
  }
  const ids: number[] = []
  for (const deviceId of linked) {
    if (ids.length >= deps.most) break
    const meta = { ruleId: entry.ruleId, targetId: recipient.targetId }
    try {
      if (await maySee(deps, deviceId, recipient.ownerUserId)) ids.push(deviceId)
      else {
        deps.logger.info('live view left out: its recipient may not see the camera', {
          tags: { deviceId },
          meta,
        })
      }
    } catch (err) {
      // Unknown: no camera is named to somebody who may not see it. The one reference a
      // notification always had goes, unnamed, and the exchange judges it.
      deps.logger.warn('live views cut to the first: who may see the camera could not be read', {
        tags: { deviceId },
        meta: { ...meta, error: String(err) },
      })
      return { ...asBefore, unread: true }
    }
  }
  if (ids.length === 0) return { ok: false, omitted: 'no-camera-access' }
  return { ok: true, cameras: await Promise.all(ids.map((id) => named(deps, id))) }
}

async function maySee(
  deps: NcLiveCamerasDeps,
  deviceId: number,
  ownerUserId: string,
): Promise<boolean> {
  if (deps.usersWhoSeeDevice === undefined) return true
  return (await deps.usersWhoSeeDevice(deviceId, [ownerUserId])).includes(ownerUserId)
}

async function named(deps: NcLiveCamerasDeps, deviceId: number): Promise<NcLiveCamera> {
  try {
    const name = await deps.nameOf(deviceId)
    return name === null || name === '' ? { deviceId } : { deviceId, name }
  } catch (err) {
    deps.logger.warn('live view goes without the name of its camera', {
      tags: { deviceId },
      meta: { error: String(err) },
    })
    return { deviceId }
  }
}
