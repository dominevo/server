/** The widgets of the rooms and their states, for the screenshots. Invented rooms and devices. */
import type { DeviceTile, TileLocation, TileSections } from '@dominevo/types'
import type { DashboardContent, DashboardWidget } from '@dominevo/types/client'
import { blind, dimmerOff, dimmerOn, garage, thermostat } from './controls'
import { at, pos, widget } from './documents'
import { lampOff, lampOn, lockLocked, reading, text, tile } from './tiles'

/** A light that only turns on and off. */
const plainOn = (deviceId: number, name: string): DeviceTile => ({
  ...lampOn(deviceId, name),
  value: null,
  rowActions: lampOn(deviceId, name).rowActions?.slice(0, 1),
})
const silent = (one: DeviceTile): DeviceTile => ({
  ...one,
  state: 'offline',
  tone: 'muted',
  lit: false,
  icon: 'wifi-off',
  stateText: text('Not reachable'),
  value: null,
})
export const contact = (deviceId: number, isOpen: boolean, name = 'Window'): DeviceTile =>
  tile(deviceId, {
    kind: 'sensor-binary',
    role: 'contact',
    state: isOpen ? 'open' : 'closed',
    tone: isOpen ? 'warning' : 'success',
    lit: isOpen,
    icon: isOpen ? 'door-open' : 'door-closed',
    name,
    stateText: text(isOpen ? 'Open' : 'Closed'),
  })

interface DemoRoom {
  readonly id: string
  readonly name: string
  readonly icon: TileLocation['icon']
  readonly tiles: readonly DeviceTile[]
}

const DEMO: readonly DemoRoom[] = [
  {
    id: 'living',
    name: 'Living room',
    icon: 'sofa',
    tiles: [
      dimmerOn(201, 'Sofa lamp'),
      dimmerOff(202, 'Table lamp'),
      plainOn(203, 'Shelf'),
      lampOff(204, 'Wall'),
      silent(dimmerOn(205, 'Corner lamp')),
      thermostat(206, 'waiting', 'Climate'),
      reading(207, 'temperature', 'Temperature', '21.4 °C'),
      contact(208, true),
      blind(209, 60, 'Left blind'),
      blind(210, 100, 'Right blind'),
    ],
  },
  {
    id: 'bedroom',
    name: 'Bedroom',
    icon: 'bed',
    tiles: [
      dimmerOn(211, 'Bedside lamp'),
      thermostat(212, 'heating', 'Radiator'),
      blind(213, 40, 'Bedroom blind'),
      contact(214, false),
    ],
  },
  {
    id: 'studio',
    name: 'Studio',
    icon: 'house',
    tiles: [dimmerOff(215, 'Desk lamp'), lampOff(216, 'Ceiling')],
  },
  {
    id: 'cellar',
    name: 'Cellar',
    icon: 'house',
    tiles: [
      silent(dimmerOn(217, 'Cellar lamp')),
      silent(thermostat(218, 'waiting', 'Cellar climate')),
      silent(blind(219, 0, 'Cellar blind')),
    ],
  },
  { id: 'porch', name: 'Porch', icon: 'door-open', tiles: [plainOn(220, 'Porch light')] },
  { id: 'garage', name: 'Garage', icon: 'warehouse', tiles: [garage(221), lockLocked(222)] },
]

export const ROOM_TILES: readonly DeviceTile[] = DEMO.flatMap(({ tiles }) => tiles)

export const ROOM_SECTIONS: TileSections = {
  cameras: [],
  devices: ROOM_TILES.map(({ authority }) => authority),
  locations: DEMO.map(({ id, name, icon, tiles }) => ({
    id,
    name,
    icon,
    deviceIds: tiles.map(({ authority }) => authority),
  })),
  containers: [],
}

const lights = (roomId: string): DashboardWidget =>
  widget(`lit${roomId}`, 'room-lights', [], { roomId })

const rooms = (roomId: string): DashboardWidget => widget(`all${roomId}`, 'room', [], { roomId })

const people = (id: string, devices: number[], config = {}): DashboardWidget =>
  widget(`ppl${id}`, 'people', devices, config)

/** One light of the living room on its own, on the page before the room is known. */
const lamp = widget('lamp0201', 'device-tile', [201])

interface DemoSection {
  readonly id: string
  readonly title: string
  readonly widgets: readonly DashboardWidget[]
}

const SECTIONS: readonly DemoSection[] = [
  {
    id: 'lightsof',
    title: 'Lights',
    widgets: [lights('living'), lights('bedroom'), lights('studio'), lights('porch'), lamp],
  },
  {
    id: 'theroom1',
    title: 'Rooms',
    widgets: [
      people('home1', [231, 232, 233]),
      people('other', [231, 233, 234, 235]),
      people('named', [236, 235], { homePlaceId: 'pl-house' }),
      people('nobdy', [299]),
      rooms('living'),
      rooms('bedroom'),
      rooms('studio'),
      rooms('porch'),
    ],
  },
  {
    id: 'nothing1',
    title: 'Nothing to show',
    widgets: [
      rooms('cellar'),
      rooms('garage'),
      rooms('attic'),
      lights('cellar'),
      lights('garage'),
      lights('attic'),
      people('phone', [237, 238]),
      people('gone1', [237, 238], { homePlaceId: 'pl-gone' }),
    ],
  },
]

const LOW: ReadonlySet<string> = new Set(['people', 'device-tile'])
const heightOf = ({ widgetId }: DashboardWidget): number => (LOW.has(widgetId) ? 1 : 2)
const heightsOf = (widgets: readonly DashboardWidget[]): number =>
  widgets.reduce((sum, one) => sum + heightOf(one), 0)
const itemsOf = ({ widgets }: DemoSection) =>
  widgets.map((one, i) => at(one.id, 0, heightsOf(widgets.slice(0, i)), 4, heightOf(one)))
const topOf = (index: number): number =>
  SECTIONS.slice(0, index).reduce((top, { widgets }) => top + heightsOf(widgets) + 1, 0)

export const DEMO_ROOMS: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    {
      id: 'roomspag',
      title: 'Rooms',
      icon: 'house',
      sections: SECTIONS.map(({ id, title, widgets }) => ({ id, title, widgets: [...widgets] })),
      layouts: {
        phone: { sections: SECTIONS.map((one, i) => pos(one.id, 0, topOf(i), 4, ...itemsOf(one))) },
        desktop: { sections: SECTIONS.map((one, i) => pos(one.id, i * 4, 0, 4, ...itemsOf(one))) },
      },
    },
  ],
}
