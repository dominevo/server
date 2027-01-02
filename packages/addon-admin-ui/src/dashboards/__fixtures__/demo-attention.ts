/**
 * What needs a hand at every size, for the screenshots (`?dashboards=attention`): an invented home
 * with low batteries, consumables and devices offline, and the tiles of a hub that did not read.
 */
import type { DeviceAttention, DeviceAttentionFamily, DeviceAttentionRow } from '@dominevo/types'
import type {
  DashboardContent,
  DashboardSection,
  DashboardWidget,
  GridItem,
} from '@dominevo/types/client'
import { at, pos, widget } from './documents'

const HOUR = 3_600_000

const battery = (
  deviceId: number,
  name: string,
  place: string,
  value: number,
): DeviceAttentionRow => ({
  deviceId,
  name,
  place,
  item: null,
  word: 'low',
  level: { value, unit: '%' },
  since: null,
})

interface Consumable {
  readonly deviceId: number
  readonly device: string
  readonly key: string
  readonly name: string
  readonly value: number | null
  readonly resettable: boolean
}

const consumable = (one: Consumable): DeviceAttentionRow => ({
  deviceId: one.deviceId,
  name: one.device,
  place: 'Hall',
  item: { key: one.key, name: one.name, resettable: one.resettable },
  word: one.value === null ? 'full' : 'low',
  level: one.value === null ? null : { value: one.value, unit: '%' },
  since: null,
})

const BATTERIES: readonly DeviceAttentionRow[] = [
  battery(31, 'Cellar door', 'Cellar', 4),
  battery(32, 'Window sensor', 'Study', 9),
  battery(33, 'Remote', 'Living room', 12),
  battery(34, 'Thermostat', 'Bathroom', 14),
  battery(35, 'Push button', 'Entrance', 17),
  battery(36, 'Water sensor', 'Kitchen', 18),
  battery(37, 'Door lock', 'Entrance', 19),
]
const CONSUMABLES: readonly DeviceAttentionRow[] = [
  consumable({
    deviceId: 41,
    device: 'Purifier',
    key: 'filter',
    name: 'Air filter',
    value: 3,
    resettable: true,
  }),
  consumable({
    deviceId: 42,
    device: 'Printer',
    key: 'toner',
    name: 'Black toner',
    value: 8,
    resettable: false,
  }),
  consumable({
    deviceId: 43,
    device: 'Vacuum',
    key: 'brush',
    name: 'Brush',
    value: 11,
    resettable: true,
  }),
  consumable({
    deviceId: 43,
    device: 'Vacuum',
    key: 'bin',
    name: 'Dust bin',
    value: null,
    resettable: true,
  }),
]
const offlineAt = (now: number): readonly DeviceAttentionRow[] =>
  [
    { deviceId: 51, name: 'Garden plug', ago: 72 * HOUR },
    { deviceId: 52, name: 'Gate sensor with a long name', ago: 5 * HOUR },
    { deviceId: 53, name: 'Stair light', ago: HOUR / 3 },
  ].map(({ deviceId, name, ago }) => ({
    deviceId,
    name,
    place: 'Garden',
    item: null,
    word: 'offline',
    level: null,
    since: now - ago,
  }))

const read = (
  rows: readonly DeviceAttentionRow[],
  threshold: number | null,
  unread = 0,
): DeviceAttentionFamily => ({
  state: 'read',
  threshold,
  total: rows.length,
  unread,
  rows: [...rows],
})

/** The thresholds that steer the invented hub. */
const NOTHING_LOW = 5
const NOT_READ = 6
export const ATTENTION_HUB_AWAY = 7

export interface DemoAttentionInput {
  readonly families: readonly string[]
  readonly batteryPercent?: number | undefined
}

/** The answer of the invented hub; it throws for the tile whose hub is away. */
export function demoAttention(input: DemoAttentionInput, now: number): DeviceAttention {
  const asks = (family: string): boolean => input.families.includes(family)
  const steer = input.batteryPercent
  if (steer === ATTENTION_HUB_AWAY) throw new Error('the invented hub is away')
  const unread = steer === NOT_READ
  return {
    checkedAt: now,
    freshUntil: now + 60_000,
    families: {
      batteries: !asks('batteries')
        ? null
        : unread
          ? { state: 'unread' }
          : read(steer === NOTHING_LOW ? [] : BATTERIES, 20),
      consumables: !asks('consumables')
        ? null
        : unread
          ? { state: 'unread' }
          : read(CONSUMABLES, null),
      offline: !asks('offline') ? null : read(offlineAt(now), null, unread ? 2 : 0),
    },
  }
}

type Cell = readonly [id: string, show: string, steer: number | undefined, place: GridItem]

const cell = (
  id: string,
  show: string,
  place: readonly [x: number, y: number, w: number, h: number],
  steer?: number,
): Cell => [id, show, steer, at(id, ...place)]

const GROUPS: readonly (readonly [id: string, title: string, cells: readonly Cell[]])[] = [
  [
    'attnsmall',
    'Small',
    [
      cell('attnbat1', 'batteries', [0, 0, 1, 1]),
      cell('attncon1', 'consumables', [1, 0, 1, 1]),
      cell('attnoff1', 'offline', [2, 0, 1, 1]),
      cell('attnzer1', 'batteries', [3, 0, 1, 1], NOTHING_LOW),
      cell('attnbat2', 'batteries', [0, 1, 2, 1]),
      cell('attnoff2', 'offline', [2, 1, 2, 1]),
      cell('attnall1', 'all', [0, 2, 4, 1]),
    ],
  ],
  [
    'attnhalf',
    'Half width',
    [
      cell('attnbat3', 'batteries', [0, 0, 2, 2]),
      cell('attnoff3', 'offline', [2, 0, 2, 2]),
      cell('attncon3', 'consumables', [0, 2, 2, 2]),
      cell('attnzer3', 'batteries', [2, 2, 2, 2], NOTHING_LOW),
    ],
  ],
  [
    'attnfull',
    'Full width',
    [cell('attncon4', 'consumables', [0, 0, 4, 2]), cell('attnbat4', 'batteries', [0, 2, 4, 2])],
  ],
  ['attneverything', 'Everything', [cell('attnall4', 'all', [0, 0, 4, 4])]],
  [
    'attnunread',
    'Not read',
    [
      cell('attnunb1', 'batteries', [0, 0, 2, 2], NOT_READ),
      cell('attnuno1', 'offline', [2, 0, 2, 2], NOT_READ),
      cell('attnunb2', 'batteries', [0, 2, 1, 1], NOT_READ),
      cell('attnunc2', 'consumables', [1, 2, 1, 1], NOT_READ),
      cell('attnawa2', 'batteries', [2, 2, 2, 1], ATTENTION_HUB_AWAY),
      // Two families not read beside one with rows: the count that is known, marked as not all of it.
      cell('attnpar1', 'all', [0, 3, 1, 1], NOT_READ),
      cell('attnpar2', 'all', [1, 3, 2, 1], NOT_READ),
    ],
  ],
]

const drawn = ([id, show, steer]: Cell): DashboardWidget =>
  widget(id, 'attention', [], { show, ...(steer !== undefined && { batteryPercent: steer }) })

const SECTIONS: readonly DashboardSection[] = GROUPS.map(([id, title, cells]) => ({
  id,
  title,
  widgets: cells.map(drawn),
}))

export const DEMO_ATTENTION: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    {
      id: 'attnhome',
      title: 'To fix',
      icon: 'house',
      sections: [...SECTIONS],
      layouts: {
        desktop: {
          sections: GROUPS.map(([id, , cells], i) =>
            pos(id, (i % 3) * 4, Math.floor(i / 3), 4, ...cells.map(([, , , place]) => place)),
          ),
        },
        phone: {
          sections: GROUPS.map(([id, , cells], i) =>
            pos(id, 0, i, 4, ...cells.map(([, , , place]) => place)),
          ),
        },
      },
    },
  ],
}
