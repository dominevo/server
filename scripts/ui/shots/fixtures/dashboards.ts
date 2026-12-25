/** The tiles and the history of the demo dashboards; the dashboards are in `stubs/dashboards-port.ts`. */
import { DEMO_TILES } from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-home'
import { defineFixtures } from './_define'

const DAY_MS = 86_400_000
const STEP_MS = 900_000
const KEY = 'cap:temperature-sensor.celsius'

interface ReadManyInput {
  readonly from: number
  readonly to: number
}

/** A calm day: lower at dawn, higher in the afternoon. */
const degrees = (t: number): number => 20.4 + 0.9 * Math.sin((t / DAY_MS) * Math.PI * 2 - 2)

const series = {
  key: KEY,
  scope: '',
  kind: 'gauge',
  unit: '°C',
  values: null,
  displayName: 'Temperature',
  source: 'cap',
}

function dayOf({ from, to }: ReadManyInput) {
  const count = Math.floor((to - from) / STEP_MS)
  const points = Array.from({ length: count }, (_, i) => {
    const t = from + i * STEP_MS
    const v = degrees(t)
    return { t, count: 1, min: v, max: v, mean: v, twMean: v, last: v }
  })
  return { resolution: 'raw', series: [{ scope: '', points, before: null }] }
}

interface SearchInput {
  readonly ids?: readonly number[]
  readonly types?: readonly string[]
  readonly text?: string
}

const device = (id: number, name: string, type: string, location: string) => ({
  id,
  name,
  type,
  location,
  integrationId: 'mqtt',
  integrationLabel: 'MQTT',
  online: true,
  disabled: false,
  compatible: true,
  values: [],
})

const DEVICES = [
  device(101, 'Entrance', 'camera', 'Hall'),
  device(111, 'Sofa lamp', 'light', 'Living room'),
  device(112, 'Living room curtain', 'cover', 'Living room'),
  device(113, 'Heating', 'climate', 'Living room'),
  device(114, 'Television', 'media-player', 'Living room'),
  device(115, 'Temperature', 'sensor', 'Living room'),
  device(116, 'Front door', 'lock', 'Hall'),
  device(117, 'Kitchen light', 'light', 'Kitchen'),
  device(123, 'Kitchen television', 'media-player', 'Kitchen'),
]

function search({ ids, types }: SearchInput) {
  const items = DEVICES.filter(
    ({ id, type }) => (ids?.includes(id) ?? true) && (types?.includes(type) ?? true),
  )
  return {
    items,
    nextCursor: null,
    total: items.length,
    compatibleTotal: items.length,
    fleetTotal: DEVICES.length,
    hiddenIncompatible: 0,
    facets: { locations: [], integrations: [], types: [] },
    suggested: [],
    missingIds: (ids ?? []).filter((id) => !DEVICES.some((one) => one.id === id)),
  }
}

const ROOMS = {
  cameras: [101],
  devices: [111, 112, 113, 114, 115, 116, 117, 123],
  locations: [
    { id: 'living', name: 'Living room', icon: 'sofa', deviceIds: [111, 112, 113, 114, 115] },
    { id: 'hall', name: 'Hall', icon: 'door-open', deviceIds: [101, 116] },
    { id: 'kitchen', name: 'Kitchen', icon: 'utensils', deviceIds: [117, 123] },
  ],
  containers: [],
}

const addonWidget = (stableId: string, label: string, over: object = {}) => ({
  addonId: 'demo',
  stableId,
  label,
  tab: 'dashboard',
  kind: 'remote',
  remote: { remoteName: 'demo_widgets', exposedModule: './widgets', componentKey: stableId },
  bundle: 'remoteEntry.js',
  bundleUrl: '/api/addon-widgets/demo/remoteEntry.js',
  hosts: ['dashboard'],
  requires: { deviceContext: false, integrationContext: false },
  preAuth: false,
  defaultSize: 'md',
  allowedSizes: ['md'],
  defaultColumns: 6,
  defaultRows: 1,
  ...over,
})

const WEATHER_SETTINGS = {
  sections: [
    {
      id: 'main',
      title: 'Weather',
      fields: [
        { type: 'text', key: 'city', label: 'City', required: true },
        {
          type: 'select',
          key: 'unit',
          label: 'Unit',
          default: 'c',
          options: [
            { value: 'c', label: 'Celsius' },
            { value: 'f', label: 'Fahrenheit' },
          ],
        },
        { type: 'boolean', key: 'wind', label: 'Show the wind' },
      ],
    },
  ],
}

/** One built for a newer page, one whose settings cannot be read, one that is as it should be. */
const ADDON_WIDGETS = [
  addonWidget('radar', 'Radar', {
    requires: { deviceContext: false, integrationContext: false, hostApi: 99 },
  }),
  addonWidget('notes', 'Notes', { configSchema: { sections: 'broken' } }),
  addonWidget('weather', 'Weather', {
    requires: { deviceContext: true, integrationContext: false },
    configSchema: WEATHER_SETTINGS,
  }),
]

export default defineFixtures({
  area: 'dashboards',
  description: 'Dashboards: a home with every core widget, and a page with what has no state',
  handlers: {
    'addonWidgets.listWidgets': ADDON_WIDGETS,
    'deviceTiles.getTiles': ({ deviceIds }: { readonly deviceIds: readonly number[] }) => ({
      unchanged: false,
      revision: 'r1',
      tiles: deviceIds.map((id) => DEMO_TILES.get(id) ?? null),
    }),
    'deviceTiles.listSections': ROOMS,
    'deviceManager.search': search,
    'mut:deviceTiles.run': { status: 'ok', pending: false },
    'deviceHistory.listSeries': [series],
    'deviceHistory.queryMany': (input: ReadManyInput) => ({
      results: [{ ok: true, result: dayOf(input) }],
    }),
  },
})
