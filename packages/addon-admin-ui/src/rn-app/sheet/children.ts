/**
 * The children a container's sheet lists under its main one. The main child is the hub's to name;
 * a container without one is a device of its own, and all its children are listed. The hub sends the
 * children this person may see, and no others.
 */
import type { TileContainer } from '@dominevo/types'
import { containerOver, mainChildOf } from '../../dashboards/model/containers'

export function childrenOf(
  containers: readonly TileContainer[],
  deviceId: number,
): readonly number[] {
  const id = containerOver(containers, deviceId) ?? deviceId
  const found = containers.find((one) => one.id === id)
  if (!found) return []
  const main = mainChildOf(containers, id)
  return found.childIds.filter((one) => one !== main && one !== deviceId)
}
