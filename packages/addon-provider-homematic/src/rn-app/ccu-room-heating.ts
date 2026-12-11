/**
 * ccu-room-heating — which heating belongs to which room, pure. A room holds channels; a thermostat or a
 * heating group is in a room when one of the room's channels sits on the same device (a group: on the
 * device of any member). A group whose members span rooms is shown in each of them. What no room holds
 * (a group with no member in a room, a thermostat nobody put in a room) is the heating-wide part the
 * Rooms section keeps at its top.
 */
import type { CcuRoom, HeatingGroup, HeatingOverview, Thermostat } from '../ccu/ccu-schemas.js'
import { deviceAddressOf } from './ccu-model.js'

export interface RoomHeating {
  readonly groups: readonly HeatingGroup[]
  readonly thermostats: readonly Thermostat[]
}

export interface HeatingPlacement {
  readonly byRoom: ReadonlyMap<string, RoomHeating>
  /** Heating no room holds. */
  readonly outside: RoomHeating
}

function roomDevices(room: CcuRoom): ReadonlySet<string> {
  return new Set(room.channels.map((channel) => deviceAddressOf(channel.address)))
}

export function heatingByRoom(
  rooms: readonly CcuRoom[],
  overview: Pick<HeatingOverview, 'groups' | 'thermostats'>,
): HeatingPlacement {
  const devices = rooms.map((room) => ({ id: room.id, devices: roomDevices(room) }))
  const byRoom = new Map<string, RoomHeating>()
  for (const room of devices) {
    byRoom.set(room.id, {
      groups: overview.groups.filter((group) =>
        group.members.some((member) => room.devices.has(deviceAddressOf(member.address))),
      ),
      thermostats: overview.thermostats.filter((thermostat) => room.devices.has(thermostat.device)),
    })
  }
  const inSomeRoom = (device: string): boolean => devices.some((room) => room.devices.has(device))
  return {
    byRoom,
    outside: {
      groups: overview.groups.filter(
        (group) => !group.members.some((member) => inSomeRoom(deviceAddressOf(member.address))),
      ),
      thermostats: overview.thermostats.filter((thermostat) => !inSomeRoom(thermostat.device)),
    },
  }
}

/** One line for a room row: how much heating it holds, or `null` when none. */
export function roomHeatingCount(heating: RoomHeating | undefined): number {
  return heating === undefined ? 0 : heating.groups.length + heating.thermostats.length
}
