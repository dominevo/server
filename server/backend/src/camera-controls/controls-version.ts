/**
 * The version of a camera's controls list for one recipient (planning#1438).
 *
 * It is STATE-FREE on purpose: it hashes the structure the phone draws — each entry's name, icon,
 * family, guards and inputs, and every id a tap would run (the camera's own, each action's, each
 * linked device's) — and nothing the world does: not a device's state, not whether a control is
 * known yet, not which way a lock or a cover flips. So it moves when a linked device is added,
 * renamed, re-iconed, removed or moved in the list, and stays put while the door opens and closes.
 *
 * One function, used by the `controls/<dlv>` answer and by the push that carries the reference
 * (`cameraControls.listFor`): the two cannot disagree.
 */
import { createHash } from 'node:crypto'
import type { CameraControlEntry } from '@dominevo/types'

/** Characters of the digest kept: short enough for a push's byte budget, long enough to never collide in practice. */
export const CONTROLS_VERSION_LENGTH = 11

type EntryShape = readonly (string | number | boolean | null)[]

function shapeOf(entry: CameraControlEntry): EntryShape {
  if (entry.kind === 'action') {
    return ['action', entry.actionId, entry.name, entry.needsInput]
  }
  return [
    'device',
    entry.deviceId,
    entry.name,
    entry.ik,
    entry.family,
    entry.confirm,
    entry.guarded,
  ]
}

/**
 * Order-sensitive (planning#1461): the list's order is the operator's (the camera's linked-device
 * and linked-action order) and the phone draws and caches the chips in it, so a reorder alone is a
 * new version. The provider's order is stable between two reads of one configuration.
 */
export function controlsVersionOf(
  cameraDeviceId: number,
  entries: readonly CameraControlEntry[],
): string {
  const shapes = entries.map((entry) => JSON.stringify(shapeOf(entry)))
  return createHash('sha1')
    .update(JSON.stringify([cameraDeviceId, shapes]))
    .digest('base64url')
    .slice(0, CONTROLS_VERSION_LENGTH)
}
