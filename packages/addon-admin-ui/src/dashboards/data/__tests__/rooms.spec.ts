import type { TileSections } from '@dominevo/types'
import { expect, it } from 'vitest'
import { roomOf } from '../rooms'

const SECTIONS: TileSections = {
  cameras: [],
  devices: [1, 10],
  locations: [{ id: 'hall', name: 'Hall', icon: 'door-open', deviceIds: [1, 10] }],
  containers: [{ id: 10, primaryChildId: null, childIds: [11, 12] }],
  childLocations: [
    { id: 'hall', name: 'Hall', icon: 'door-open', deviceIds: [13] },
    { id: 'attic', name: 'Attic', icon: 'house', deviceIds: [12] },
  ],
}

it('has the devices of the room, and the parts of a container that are in no other room', () => {
  expect(roomOf(SECTIONS, 'hall')?.deviceIds).toEqual([1, 10, 13, 11])
})

it('is there also when only parts of a device are in it', () => {
  expect(roomOf(SECTIONS, 'attic')).toMatchObject({ name: 'Attic', deviceIds: [12] })
})

it('is not there when the hub did not send it', () => {
  expect(roomOf(SECTIONS, 'cellar')).toBeNull()
})
