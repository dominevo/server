/** Every style a device is drawn in, at every size of it, for the screenshots (`?dashboards=styles`). */
import type { BatteryStatus, DeviceDetail, DeviceTile } from '@dominevo/types'
import type { DashboardContent, DashboardWidget, GridItem } from '@dominevo/types/client'
import { type GridSize, placeNew } from '../model/layout'
import { type DrawnStyle, scaleOf, type StyleSubject, stylesOf } from '../model/style-sizes'
import {
  ALARM_STATUS,
  alarmHome,
  alarmVacation,
  BATTERY_STATUS,
  blind,
  colourDetail,
  dimmerOff,
  dimmerOn,
  fanDetail,
  fanOn,
  garage,
  PLAYER_STATUS,
  thermostat,
  vacuum,
  VACATION_STATUS,
} from './controls'
import { pos, widget } from './documents'
import {
  camera,
  lampOn,
  lockLocked,
  lockUnknown,
  offline,
  playerOff,
  playerPlaying,
  reading,
  scene,
  text,
} from './tiles'

export const STYLE_TILES: readonly DeviceTile[] = [
  dimmerOn(240),
  blind(241),
  fanOn(242),
  thermostat(243, 'heating', 'Living room'),
  lockLocked(244),
  vacuum(245, 'Robot'),
  scene(246),
  alarmHome(247),
  alarmVacation(248),
  playerPlaying(249, 'Kitchen speaker'),
  reading(250, 'temperature', 'Bathroom', '21.4°'),
  lampOn(251, 'Desk lamp'),
  offline(252),
  dimmerOff(253, 'Night lamp'),
  lockUnknown(254, 'Back door'),
  reading(255, 'temperature', 'Hall sensor', '19.8°'),
  reading(256, 'temperature', 'Garden sensor', '12.1°'),
  reading(257, 'temperature', 'Attic sensor', '24°'),
  { ...reading(258, 'humidity', 'Cellar', '—'), state: 'unknown' },
  // The hub keeps no history of this one.
  reading(262, 'humidity', 'Laundry', '48%'),
  camera(259, 'Garden'),
  playerOff(260, 'Bedroom speaker'),
  { ...playerPlaying(261, 'Bathroom speaker'), primary: null, primaryGated: true, rowActions: [] },
  { ...scene(263, 'Movie night'), state: 'running', stateText: text('Running'), primary: null },
  { ...scene(264, 'Wake up'), state: 'unknown', stateText: text('Unknown'), primary: null },
  { ...blind(265, 40, 'Moving blind'), state: 'moving', stateText: text('Opening') },
  playerPlaying(266, 'TV'),
  garage(267),
]

export const STYLE_DETAILS: readonly DeviceDetail[] = [colourDetail(240), fanDetail(242)]

const battery = (over: Partial<BatteryStatus>): object => ({
  ...BATTERY_STATUS,
  level: 12,
  ...over,
})

export const STYLE_STATUS: ReadonlyMap<number, object> = new Map<number, object>([
  [247, ALARM_STATUS],
  [248, VACATION_STATUS],
  [249, PLAYER_STATUS],
  [261, PLAYER_STATUS],
  [255, battery({})],
  [256, battery({ level: 64, charging: 'solar', chargeState: 'charging' })],
])

interface Family {
  readonly title: string
  /** `null`: it is of no device. */
  readonly deviceId: number | null
  readonly subject: StyleSubject
  readonly modes?: number
  /** A tile of the device, unless it is of one side of it. */
  readonly widgetId?: string
  readonly config?: DashboardWidget['config']
}

const FAMILIES: readonly Family[] = [
  { title: 'Light', deviceId: 240, subject: 'light' },
  { title: 'Cover', deviceId: 241, subject: 'cover' },
  { title: 'Fan', deviceId: 242, subject: 'fan' },
  { title: 'Climate', deviceId: 243, subject: 'climate' },
  { title: 'Lock', deviceId: 244, subject: 'lock' },
  { title: 'Buttons', deviceId: 245, subject: 'buttons' },
  { title: 'Scene', deviceId: 246, subject: 'scene' },
  { title: 'Alarm', deviceId: 247, subject: 'alarm', modes: 4 },
  { title: 'Alarm with six modes', deviceId: 248, subject: 'alarm', modes: 6 },
  { title: 'Player', deviceId: 249, subject: 'player' },
  { title: 'Reading', deviceId: 250, subject: 'reading' },
  { title: 'Camera', deviceId: 259, subject: 'camera', widgetId: 'camera' },
  { title: 'Battery', deviceId: 255, subject: 'battery', widgetId: 'battery' },
]

/** The widgets of the house, on a page of their own. */
const HOUSE: readonly Family[] = [
  { title: 'Energy', deviceId: 173, subject: 'energy', widgetId: 'energy' },
  { title: 'Weather', deviceId: null, subject: 'weather', widgetId: 'weather' },
  {
    title: 'Room',
    deviceId: null,
    subject: 'room',
    widgetId: 'room',
    config: { roomId: 'bedroom' },
  },
  {
    title: 'Lights of a room',
    deviceId: null,
    subject: 'lamps',
    widgetId: 'room-lights',
    config: { roomId: 'living' },
  },
]

/** The device, the style, the size, the widget it is where that is not a tile, and what it is set to. */
export type Wanted = readonly [
  deviceId: number | null,
  style: DrawnStyle,
  size: GridSize,
  widgetId?: string | undefined,
  config?: DashboardWidget['config'],
]

/** Many devices, lights only, one that is no dimmer, none that answers, nothing, and no such room. */
const ROOM_OTHERS: readonly Wanted[] = [
  ...['living', 'studio', 'cellar', 'garage', 'attic'].flatMap((roomId): readonly Wanted[] => [
    [null, 'simple', { w: 1, h: 1 }, 'room', { roomId }],
    [null, 'simple', { w: 3, h: 1 }, 'room', { roomId }],
    [null, 'control', { w: 2, h: 2 }, 'room', { roomId }],
    [null, 'simple', { w: 2, h: 1 }, 'room', { roomId }],
    [null, 'simple', { w: 4, h: 1 }, 'room', { roomId }],
    [null, 'control', { w: 4, h: 1 }, 'room', { roomId }],
    [null, 'control', { w: 4, h: 2 }, 'room', { roomId }],
  ]),
  ...['studio', 'porch', 'cellar', 'garage'].flatMap((roomId): readonly Wanted[] => [
    [null, 'control', { w: 1, h: 1 }, 'room-lights', { roomId }],
    [null, 'control', { w: 2, h: 1 }, 'room-lights', { roomId }],
    [null, 'simple', { w: 1, h: 1 }, 'room-lights', { roomId }],
    [null, 'control', { w: 2, h: 2 }, 'room-lights', { roomId }],
    [null, 'simple', { w: 2, h: 1 }, 'room-lights', { roomId }],
    [null, 'simple', { w: 4, h: 1 }, 'room-lights', { roomId }],
    [null, 'control', { w: 4, h: 1 }, 'room-lights', { roomId }],
    [null, 'control', { w: 4, h: 2 }, 'room-lights', { roomId }],
  ]),
]

/** More parts, an old forecast, and places nobody can say the weather of. */
const HOUSE_OTHERS: readonly Wanted[] = [
  [177, 'chart', { w: 2, h: 2 }, 'energy'],
  [177, 'simple', { w: 2, h: 1 }, 'energy'],
  [177, 'chart', { w: 4, h: 1 }, 'energy'],
  [177, 'chart', { w: 4, h: 2 }, 'energy'],
  ...['p-lake', 'p-own', 'p-gone', 'p-other'].flatMap((placeId): readonly Wanted[] => [
    [null, 'simple', { w: 1, h: 1 }, 'weather', { placeId }],
    [null, 'simple', { w: 3, h: 1 }, 'weather', { placeId }],
    [null, 'chart', { w: 2, h: 2 }, 'weather', { placeId }],
    [null, 'simple', { w: 2, h: 1 }, 'weather', { placeId }],
    [null, 'simple', { w: 4, h: 1 }, 'weather', { placeId }],
    [null, 'chart', { w: 4, h: 2 }, 'weather', { placeId }],
  ]),
]

/** Away, off, not known: the states a style is also drawn in. */
const OTHERS: readonly Wanted[] = [
  [252, 'control', { w: 1, h: 1 }],
  [252, 'control', { w: 2, h: 1 }],
  [253, 'control', { w: 1, h: 1 }],
  [252, 'control', { w: 2, h: 2 }],
  [253, 'control', { w: 2, h: 2 }],
  [253, 'control', { w: 2, h: 1 }],
  [254, 'control', { w: 2, h: 1 }],
  [251, 'control', { w: 2, h: 1 }],
  [251, 'control', { w: 2, h: 2 }],
  [254, 'simple', { w: 1, h: 1 }],
  [260, 'image', { w: 2, h: 2 }],
  [261, 'image', { w: 2, h: 2 }],
  [260, 'image', { w: 2, h: 3 }],
  [261, 'image', { w: 2, h: 3 }],
  [258, 'chart', { w: 2, h: 1 }],
  [258, 'chart', { w: 2, h: 2 }],
  [262, 'chart', { w: 2, h: 1 }],
  [262, 'chart', { w: 2, h: 2 }],
  [256, 'chart', { w: 2, h: 1 }, 'battery'],
  [256, 'chart', { w: 2, h: 2 }, 'battery'],
  [257, 'chart', { w: 2, h: 1 }, 'battery'],
  [257, 'chart', { w: 2, h: 2 }, 'battery'],
  [258, 'chart', { w: 4, h: 1 }],
  [258, 'chart', { w: 4, h: 2 }],
  [263, 'control', { w: 2, h: 1 }],
  [264, 'control', { w: 2, h: 1 }],
  [263, 'control', { w: 1, h: 1 }],
  [264, 'control', { w: 1, h: 1 }],
  [265, 'control', { w: 2, h: 2 }],
  [265, 'control', { w: 2, h: 3 }],
  [266, 'simple', { w: 2, h: 1 }],
  [266, 'simple', { w: 1, h: 1 }],
  [266, 'simple', { w: 4, h: 1 }],
]

interface Placed {
  readonly widget: DashboardWidget
  readonly item: GridItem
}

export const COLUMNS = 4
/** The width of the page of a desktop. */
export const ACROSS = 3

const styledWidget = (
  id: string,
  [deviceId, style, , widgetId, config]: Wanted,
): DashboardWidget => ({
  ...widget(id, widgetId ?? 'device-tile', deviceId === null ? [] : [deviceId], config),
  look: { style },
})

export function packed(
  prefix: string,
  wanted: readonly Wanted[],
  columns: number = COLUMNS,
): readonly Placed[] {
  return wanted.reduce<readonly Placed[]>((placed, one, at) => {
    const id = `${prefix}${String(at).padStart(4, '0')}`
    const rect = placeNew(
      placed.map(({ item }) => item),
      one[2],
      columns,
    )
    return [...placed, { widget: styledWidget(id, one), item: { id, ...rect } }]
  }, [])
}

export interface PlacedSection {
  readonly id: string
  readonly title: string
  readonly placed: readonly Placed[]
}

/** Each family in all its styles, at every size of them. `mark` tells the ids of a page apart. */
const inEveryStyle = (mark: string, families: readonly Family[]): readonly PlacedSection[] =>
  families.map(({ title, deviceId, subject, modes, widgetId, config }, at) => ({
    id: `styles${mark}${String(at).padStart(2, '0')}`,
    title,
    placed: packed(
      `st${mark}${String(at).padStart(2, '0')}`,
      stylesOf(subject).flatMap((style) =>
        (scaleOf(subject, style, modes ?? null)?.sizes ?? [])
          .filter(({ w }) => w <= COLUMNS)
          .map((size): Wanted => [deviceId, style, size, widgetId, config]),
      ),
    ),
  }))

const SECTIONS: readonly PlacedSection[] = [
  ...inEveryStyle('', FAMILIES),
  { id: 'styles99', title: 'Other states', placed: packed('st99', OTHERS) },
]
const HOUSE_SECTIONS: readonly PlacedSection[] = [
  ...inEveryStyle('h', HOUSE),
  { id: 'stylesh99', title: 'Other houses', placed: packed('sth99', HOUSE_OTHERS) },
  { id: 'stylesh97', title: 'Other rooms', placed: packed('sth97', ROOM_OTHERS) },
]

/** What is wider than a phone, side by side; there each is as wide as the page. */
const WIDE = packed(
  'st98',
  [
    [243, 'chart', { w: 6, h: 2 }],
    [243, 'chart', { w: 6, h: 3 }],
    [250, 'chart', { w: 6, h: 2 }],
    [250, 'chart', { w: 6, h: 3 }],
    [259, 'image', { w: 6, h: 3 }, 'camera'],
  ],
  COLUMNS * ACROSS,
)
const HOUSE_WIDE = packed(
  'sth98',
  [
    [173, 'chart', { w: 6, h: 2 }, 'energy'],
    [177, 'chart', { w: 6, h: 2 }, 'energy'],
    [null, 'chart', { w: 6, h: 2 }, 'weather'],
    [null, 'control', { w: 6, h: 2 }, 'room', { roomId: 'bedroom' }],
    [null, 'control', { w: 6, h: 2 }, 'room', { roomId: 'living' }],
    [null, 'control', { w: 6, h: 2 }, 'room-lights', { roomId: 'living' }],
  ],
  COLUMNS * ACROSS,
)

const rowsOf = (placed: readonly Placed[]): number =>
  Math.max(...placed.map(({ item }) => item.y + item.h))

/** The sections one under the other, in as many columns of four as the page has, and the wide one. */
function sectionsIn(across: number, stacked: readonly PlacedSection[], wide: PlacedSection) {
  const bottoms = Array.from({ length: across }, () => 0)
  const sections = stacked.map(({ id, placed }) => {
    const column = bottoms.indexOf(Math.min(...bottoms))
    const y = bottoms[column] ?? 0
    bottoms[column] = y + rowsOf(placed)
    return pos(id, column * COLUMNS, y, COLUMNS, ...placed.map(({ item }) => item))
  })
  const columns = COLUMNS * across
  const items = wide.placed.reduce<readonly GridItem[]>((all, { item }) => {
    const size = { w: Math.min(item.w, columns), h: item.h }
    return [...all, { id: item.id, ...placeNew(all, size, columns) }]
  }, [])
  return [...sections, pos(wide.id, 0, Math.max(...bottoms), columns, ...items)]
}

export function pageOf(
  id: string,
  title: string,
  stacked: readonly PlacedSection[],
  wide: PlacedSection,
): DashboardContent['pages'][number] {
  return {
    id,
    title,
    icon: 'house',
    sections: [...stacked, wide].map((one) => ({
      id: one.id,
      title: one.title,
      widgets: one.placed.map((placed) => placed.widget),
    })),
    layouts: {
      phone: { sections: sectionsIn(1, stacked, wide) },
      desktop: { sections: sectionsIn(ACROSS, stacked, wide) },
    },
  }
}

export const DEMO_STYLES: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    pageOf('stylepag', 'Styles', SECTIONS, { id: 'styles98', title: 'Wide', placed: WIDE }),
    pageOf('stylehse', 'House', HOUSE_SECTIONS, {
      id: 'stylesh98',
      title: 'Wide',
      placed: HOUSE_WIDE,
    }),
  ],
}
