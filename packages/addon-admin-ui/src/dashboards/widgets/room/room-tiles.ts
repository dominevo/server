/** The tiles of the devices of a room, each device once. Pure. */
import type { DeviceTile } from '@dominevo/types'
import type { TileRead } from '../../data/page-tiles'

export interface RoomDevice {
  /** The one the page was read with. */
  readonly deviceId: number
  readonly tile: DeviceTile
}

export type RoomDevices =
  /** At least one of them is still being read. */
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  | {
      readonly status: 'ok'
      readonly devices: readonly RoomDevice[]
      /** So many could not be read: nobody knows what they are. */
      readonly unread: number
    }

/** A container answers with the tile of the child it stands for, which is in the room as well. */
const shownDevice = ({ ref, authority }: DeviceTile): number =>
  ref.kind === 'device' ? ref.deviceId : authority

export function roomDevicesOf(
  deviceIds: readonly number[],
  tileOf: (deviceId: number) => TileRead,
): RoomDevices {
  const reads = deviceIds.map((deviceId) => ({ deviceId, read: tileOf(deviceId) }))
  // A part of a room is not the room: counted or commanded, it would pass for the whole of it.
  if (reads.some(({ read }) => read.status === 'pending')) return { status: 'pending' }
  const known = reads.flatMap(({ deviceId, read }) =>
    read.status === 'ok' ? [{ deviceId, tile: read.tile }] : [],
  )
  const unread = reads.filter(({ read }) => read.status === 'failed').length
  if (known.length === 0 && unread > 0) return { status: 'failed' }
  const once = new Map(known.toReversed().map((one) => [shownDevice(one.tile), one] as const))
  return { status: 'ok', devices: [...once.values()].toReversed(), unread }
}

/** It says nothing of how it is: it is told apart from what is off or closed. */
export const isSilent = ({ state }: DeviceTile): boolean =>
  state === 'offline' || state === 'unknown'
