import type { TileLocation, TileSections } from '@dominevo/types'
import { DashboardSectionSchema } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { sectionFromRoom } from '../room-section'

const KITCHEN: TileLocation = {
  id: 'kitchen',
  name: 'Kitchen',
  icon: 'utensils',
  deviceIds: [101, 102, 103],
}
const HOME: TileSections = {
  cameras: [102],
  devices: [101, 103],
  locations: [KITCHEN],
  containers: [{ id: 103, primaryChildId: 104, childIds: [104, 105] }],
}

describe('a section made from a room', () => {
  it('has the name and icon of the room and one widget for each device, a camera as a camera', () => {
    const section = sectionFromRoom(KITCHEN, HOME)
    expect(section).toMatchObject({ title: 'Kitchen', icon: 'utensils' })
    expect(section.widgets.map(({ widgetId, devices }) => [widgetId, ...devices])).toEqual([
      ['device-tile', 101],
      ['camera', 102],
      ['device-tile', 103],
    ])
    expect(DashboardSectionSchema.safeParse(section).success).toBe(true)
  })

  it('draws its devices in the style with their buttons, and leaves a camera as it is', () => {
    const looks = sectionFromRoom(KITCHEN, HOME).widgets.map(({ look }) => look?.style)
    expect(looks).toEqual(['control', undefined, 'control'])
  })

  it('has one widget for a container, also if its children are listed with it', () => {
    const room = { ...KITCHEN, deviceIds: [103, 104, 105, 103] }
    expect(sectionFromRoom(room, HOME).widgets.map(({ devices }) => devices)).toEqual([[103]])
  })

  it('is a copy: what the room becomes later does not change it', () => {
    const room = { ...KITCHEN, deviceIds: [...KITCHEN.deviceIds] }
    const section = sectionFromRoom(room, HOME)
    room.deviceIds.push(106)
    room.name = 'Pantry'
    expect(section.title).toBe('Kitchen')
    expect(section.widgets).toHaveLength(3)
  })

  it('made twice shares no id', () => {
    const ids = [sectionFromRoom(KITCHEN, HOME), sectionFromRoom(KITCHEN, HOME)].flatMap(
      ({ id, widgets }) => [id, ...widgets.map((one) => one.id)],
    )
    expect(new Set(ids).size).toBe(8)
  })
})
