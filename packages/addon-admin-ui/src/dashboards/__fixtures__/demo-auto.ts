/** The page of the screenshots with what the hub works out. Invented devices. */
import type { DeviceTile, ResolvedWidget, ResolveWidgetItem } from '@dominevo/types'
import type { DashboardPage, DashboardWidget } from '@dominevo/types/client'
import { at, pos, widget } from './documents'
import * as tiles from './tiles'

const list = (id: string, rule: object, over: object = {}): DashboardWidget =>
  widget(id, 'auto-list', [], { rule, sort: 'room', limit: 10, empty: 'say', ...over })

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

export const demoAnswerOf = ({ widgetId, config }: ResolveWidgetItem): ResolvedWidget => ({
  kind: 'list',
  widgetId,
  ...(LISTS[kindOf(config)] ?? found({})),
})
