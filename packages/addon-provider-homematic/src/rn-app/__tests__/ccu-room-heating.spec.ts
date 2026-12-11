import { describe, expect, it } from 'vitest'
import type { CcuRoom, HeatingGroup, Thermostat } from '../../ccu/ccu-schemas.js'
import { heatingByRoom, roomHeatingCount } from '../ccu-room-heating.js'

const ch = (address: string) => ({ address, name: null, deviceName: null, deviceType: null })
const room = (id: string, ...channels: string[]): CcuRoom => ({
  id,
  name: id,
  channels: channels.map(ch),
})
const thermostat = (device: string): Thermostat => ({
  device,
  channel: `${device}:1`,
  name: null,
  currentTemperature: 20,
  targetTemperature: 21,
  mode: 'auto',
  activity: 'idle',
})
const group = (id: number, ...members: string[]): HeatingGroup => ({
  id,
  name: `g${id}`,
  type: 'HEATING',
  typeLabel: null,
  deviceAddress: null,
  forbidSingleOperation: false,
  members: members.map((address) => ({
    address,
    type: 'HEATING_CLIMATECONTROL_TRANSCEIVER',
    deviceName: null,
  })),
})

describe('heating per room', () => {
  const rooms = [room('r1', 'T1:1'), room('r2', 'T2:1', 'T3:1')]
  const overview = {
    thermostats: [thermostat('T1'), thermostat('T2'), thermostat('T9')],
    groups: [group(1, 'T1:1', 'T2:1'), group(2, 'T9:1')],
  }
  const placed = heatingByRoom(rooms, overview)

  it('puts a thermostat in the room that holds one of its channels', () => {
    expect(placed.byRoom.get('r1')?.thermostats.map((t) => t.device)).toEqual(['T1'])
    expect(placed.byRoom.get('r2')?.thermostats.map((t) => t.device)).toEqual(['T2'])
  })

  it('shows a group in every room one of its members is in', () => {
    expect(placed.byRoom.get('r1')?.groups.map((g) => g.id)).toEqual([1])
    expect(placed.byRoom.get('r2')?.groups.map((g) => g.id)).toEqual([1])
  })

  it('keeps what no room holds at the top', () => {
    expect(placed.outside.thermostats.map((t) => t.device)).toEqual(['T9'])
    expect(placed.outside.groups.map((g) => g.id)).toEqual([2])
  })

  it('counts a room heating', () => {
    expect(roomHeatingCount(placed.byRoom.get('r1'))).toBe(2)
    expect(roomHeatingCount(undefined)).toBe(0)
  })
})
