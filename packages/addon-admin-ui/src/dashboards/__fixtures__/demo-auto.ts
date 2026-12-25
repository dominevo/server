/** The page of the screenshots with what the hub works out. Invented devices. */
import type { DeviceTile, ResolvedWidget, ResolveWidgetItem } from '@dominevo/types'
import type { DashboardPage, DashboardWidget } from '@dominevo/types/client'
import { at, pos, widget } from './documents'
import * as tiles from './tiles'

const list = (id: string, rule: object, over: object = {}): DashboardWidget =>
  widget(id, 'auto-list', [], { rule, sort: 'room', limit: 10, empty: 'say', ...over })

const reading = (name: string, deviceId: number, cap: string, path: string) => ({
  name,
  deviceId,
  cap,
  path,
})
const watts = (name: string, id: number) => reading(name, id, 'power-meter', 'power')
const degrees = (name: string, id: number) => reading(name, id, 'temperature-sensor', 'temperature')
const value = (id: string, title: string | null, config: object): DashboardWidget =>
  widget(id, 'computed-value', [], { ...(title !== null && { title }), ...config })

const VALUES: readonly DashboardWidget[] = [
  value('housepow', 'House power', {
    op: 'sum',
    inputs: [watts('a', 161), watts('b', 162), watts('c', 163), watts('d', 164)],
    decimals: 2,
    thresholds: [
      { from: 1500, tone: 'warning' },
      { from: 3000, tone: 'danger' },
    ],
  }),
  value('hometemp', 'Temperature at home', {
    op: 'mean',
    inputs: ['a', 'b', 'c', 'd', 'e'].map((name, i) => degrees(name, 171 + i)),
  }),
  value('lightcnt', null, { op: 'count', rule: { kind: 'light', test: 'active' } }),
  value('sleeping', 'Bedroom temperature', {
    op: 'median',
    // The device of the last one was removed.
    inputs: [degrees('a', 171), degrees('b', 172), { ...degrees('c', 173), deviceId: null }],
  }),
  value('outinout', 'Outside compared to inside', {
    op: 'difference',
    inputs: [degrees('a', 176), degrees('b', 171)],
  }),
  value('sunpower', 'Energy from the sun', {
    op: 'sum',
    // The device of the second one was removed.
    inputs: ['a', 'b', 'c'].map((name, i) => ({
      ...reading(name, 165 + i, 'energy-meter', 'energy'),
      ...(name === 'b' && { deviceId: null }),
    })),
  }),
]
/** Six cells, `columns` beside each other. */
const inRows = (columns: number, w: number) =>
  VALUES.map(({ id }, i) => at(id, (i % columns) * w, Math.floor(i / columns), w, 1))

export const DEMO_AUTO_PAGE: DashboardPage = {
  id: 'nowpage1',
  title: 'Now',
  icon: 'sun',
  sections: [
    {
      id: 'nowhome1',
      title: 'Now at home',
      icon: 'house',
      widgets: [
        list('lightson', { kind: 'light', test: 'active' }),
        list('lowbatts', { kind: 'battery', test: { operator: 'lt', value: 20 } }),
        list('openings', { kind: 'contact', test: 'active' }),
        list('unlocked', { kind: 'lock', test: 'inactive' }),
      ],
    },
    { id: 'nownumbs', title: 'Numbers', icon: 'gauge', widgets: [...VALUES] },
  ],
  layouts: {
    desktop: {
      sections: [
        pos(
          'nowhome1',
          0,
          0,
          12,
          at('lightson', 0, 0, 4, 3),
          at('lowbatts', 4, 0, 4, 3),
          at('openings', 8, 0, 4, 1),
          at('unlocked', 8, 1, 4, 1),
        ),
        pos('nownumbs', 0, 4, 12, ...inRows(4, 3)),
      ],
    },
    phone: {
      sections: [
        pos(
          'nowhome1',
          0,
          0,
          4,
          at('lightson', 0, 0, 4, 3),
          at('lowbatts', 0, 3, 4, 3),
          at('openings', 0, 6, 4, 1),
          at('unlocked', 0, 7, 4, 1),
        ),
        pos('nownumbs', 0, 9, 4, ...inRows(2, 2)),
      ],
    },
  },
}

const sensor = (deviceId: number, name: string): DeviceTile =>
  tiles.tile(deviceId, { kind: 'sensor-binary', role: 'contact', icon: 'door-closed', name })

export const DEMO_AUTO_TILES: readonly DeviceTile[] = [
  tiles.lampOn(141, 'Stairs light'),
  tiles.lampOn(142, 'Desk lamp'),
  tiles.lampOn(143, 'Garden light'),
  sensor(151, 'Bathroom window'),
  sensor(152, 'Garage door'),
  tiles.lockLocked(153),
]

const row = (deviceId: number, room: string, value: number | null = null) => ({
  deviceId,
  room,
  value,
})
type ListAnswer = Omit<Extract<ResolvedWidget, { kind: 'list' }>, 'kind' | 'widgetId'>
const found = (over: Partial<ListAnswer>): ListAnswer => ({
  rows: [],
  unit: '',
  decimals: null,
  matched: over.rows?.length ?? 0,
  checked: 5,
  unread: 0,
  ...over,
})

const LISTS: Readonly<Record<string, ListAnswer>> = {
  light: found({
    rows: [row(143, 'Garden'), row(141, 'Hall'), row(111, 'Living room'), row(142, 'Study')],
    checked: 11,
  }),
  battery: found({
    rows: [row(151, 'Bathroom', 6), row(153, 'Hall', 14), row(152, 'Garage', 18)],
    unit: '%',
    decimals: 0,
    checked: 11,
    unread: 1,
  }),
  contact: found({ checked: 9 }),
  lock: found({ checked: 3, unread: 1 }),
}

function kindOf(config: unknown): string {
  const rule: unknown = typeof config === 'object' && config && Reflect.get(config, 'rule')
  return String(typeof rule === 'object' && rule && Reflect.get(rule, 'kind'))
}

type ValueAnswer = Omit<Extract<ResolvedWidget, { kind: 'value' }>, 'kind' | 'widgetId'>
const gives = (over: Partial<ValueAnswer>): ValueAnswer => ({
  value: null,
  unit: '',
  baseUnit: '',
  decimals: null,
  tone: 'normal',
  used: 1,
  total: 1,
  ...over,
})
const celsius = { unit: '°C', baseUnit: '°C', decimals: 1 }

/** By the calculation: each is on the page once, and a sum twice. */
const NUMBERS: Readonly<Record<string, ValueAnswer>> = {
  sum: gives({
    value: 1.84,
    unit: 'kW',
    baseUnit: 'W',
    decimals: 2,
    tone: 'warning',
    used: 4,
    total: 4,
  }),
  mean: gives({ value: 20.9, ...celsius, used: 5, total: 5 }),
  count: gives({ value: 4, decimals: 0, used: 10, total: 11 }),
  median: gives({ value: 19.8, ...celsius, used: 2, total: 3 }),
  formula: gives({ value: 1.24, unit: 'kW', baseUnit: 'kW', decimals: 2, used: 4, total: 4 }),
  difference: gives({ value: -6.4, ...celsius, used: 2, total: 2 }),
}
const NO_SUN = gives({ used: 2, total: 3, reason: 'unread' })

function valueOf({ widgetId, config }: ResolveWidgetItem): ValueAnswer {
  const op: unknown = typeof config === 'object' && config && Reflect.get(config, 'op')
  return widgetId === 'sunpower' ? NO_SUN : (NUMBERS[String(op)] ?? gives({}))
}

export function demoAnswerOf(item: ResolveWidgetItem): ResolvedWidget {
  const { widgetId, widget: kind, config } = item
  return kind === 'computed-value'
    ? { kind: 'value', widgetId, ...valueOf(item) }
    : { kind: 'list', widgetId, ...(LISTS[kindOf(config)] ?? found({})) }
}
