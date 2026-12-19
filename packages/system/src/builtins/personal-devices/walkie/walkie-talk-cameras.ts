import type { CapCaller } from '@dominevo/types'
import type { WalkieTalkCamera } from './walkie-service.js'

/** The capability a camera is talked to through. */
export const WALKIE_TALK_CAP = 'intercom'

export interface WalkieTalkCameraDeps {
  /** Every camera the hub knows (`deviceManager.listAll`, slim, cameras only). */
  cameras(): Promise<readonly { readonly id: number; readonly name: string; readonly online: boolean }[]>
  /** Which of `userIds` may open the device (`auth.usersWhoSeeDevice`). */
  usersWhoSeeDevice(deviceId: number, userIds: readonly string[]): Promise<readonly string[]>
  /** The capability names bound on each device (`deviceManager.getBindingsBatch`). */
  boundCaps(deviceIds: readonly number[]): Promise<ReadonlyMap<number, readonly string[]>>
}

/**
 * The cameras the caller may view that have an `intercom` binding. A camera without one is left
 * out (listing it would be noise), so a camera is unavailable only when it is offline. The
 * visibility rule is the one of the doorbell call: an administrator sees all, anyone else what
 * `usersWhoSeeDevice` says. Bindings are read for the visible cameras only, per device.
 */
export async function listTalkCameras(
  deps: WalkieTalkCameraDeps,
  caller: CapCaller,
): Promise<readonly WalkieTalkCamera[]> {
  const cameras = await deps.cameras()
  const visible: typeof cameras[number][] = []
  for (const camera of cameras) {
    if (
      caller.isAdmin ||
      (await deps.usersWhoSeeDevice(camera.id, [caller.userId])).includes(caller.userId)
    ) {
      visible.push(camera)
    }
  }
  if (visible.length === 0) return []
  const bound = await deps.boundCaps(visible.map((camera) => camera.id))
  const out: WalkieTalkCamera[] = []
  for (const camera of visible) {
    if (bound.get(camera.id)?.includes(WALKIE_TALK_CAP) !== true) continue
    out.push({ deviceId: camera.id, name: camera.name, online: camera.online })
  }
  return out
}
