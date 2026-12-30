/** A container is drawn as its main child. Which child that is, the hub says: nothing here decides it. */
import type { TileContainer } from '@dominevo/types'

/** The device a widget of `deviceId` is put on: a container without a main child stays what it is. */
export const mainChildOf = (containers: readonly TileContainer[], deviceId: number): number =>
  containers.find(({ id }) => id === deviceId)?.primaryChildId ?? deviceId

/** The container `deviceId` is the main child of. */
export const containerOver = (
  containers: readonly TileContainer[],
  deviceId: number,
): number | undefined => containers.find(({ primaryChildId }) => primaryChildId === deviceId)?.id
