/** The tiles and the history of the demo dashboards; the dashboards are in `stubs/dashboards-port.ts`. */
import {
  type DemoAttentionInput,
  demoAttention,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-attention'
import {
  clusterSummary,
  recordingSummary,
  systemFine,
  systemSummary,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/system-answers'
import { demoAnswerOf } from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-auto'
import { DEMO_TILES } from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-home'
import {
  LARGE_DETAILS,
  LARGE_STATUS,
  LARGE_TILES,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-large'
import {
  EXTRAS_BATTERIES,
  EXTRAS_PLAYER,
  EXTRAS_TILES,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-extras'
import {
  STYLE_DETAILS,
  STYLE_STATUS,
  STYLE_TILES,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-styles'
import {
  READING_STATUS,
  READING_TILES,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-readings'
import {
  DEMO_PHONES,
  HOUSE_PLACE,
  PEOPLE_TILES,
  personStatus,
  phoneOf,
  trackerOf,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-people'
import {
  ROOM_SECTIONS,
  ROOM_TILES,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-rooms'
import {
  detailOf,
  garageDetail,
  lampDetail,
  lampViewOnly,
  lockDetail,
  offlineDetail,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/details'
import {
  ENERGY_STATUS,
  forecastAt,
  HEAT_PUMP_LINK,
  PLACE_HOUSE,
  PLACE_MINE,
  PLACES,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/readings'
import {
  alarmWithCode,
  thermostat,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/controls'
import {
  camera,
  playerPlaying,
} from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/tiles'
import brokerEn from '../../../../packages/addon-pipeline/i18n/en.json'
import brokerIt from '../../../../packages/addon-pipeline/i18n/it.json'
import { streamBrokerWidgets } from '../../../../packages/addon-pipeline/src/stream-broker/widget-catalog'
import analyticsEn from '../../../../packages/addon-post-analysis/i18n/en.json'
import analyticsIt from '../../../../packages/addon-post-analysis/i18n/it.json'
import { createAnalyticsWidgetsProvider } from '../../../../packages/addon-post-analysis/src/pipeline-analytics/runtime/widget-manifest'
import type { WidgetMetadata } from '../../../../packages/types/src/capabilities/addon-widgets-source.cap'
import type { DeviceTile, TileText } from '../../../../packages/types/src/index'
import type { ResolveWidgetItem } from '../../../../packages/types/src/capabilities/device-tiles.cap'
import { CARD_HANDLERS, cardDetails, dayKept, keptOf } from './_dashboard-cards'
import { defineFixtures } from './_define'
import remote from './remote'

const DAY_MS = 86_400_000
const STEP_MS = 900_000
const KEY = 'cap:temperature-sensor.temperature'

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

const HOUR_MS = 3_600_000

/** A bathroom: a shower in the middle of the day. */
const damp = (t: number, from: number): number =>
  50 + 28 * Math.exp(-(((t - from) / HOUR_MS - 12) ** 2) / 9)

/**
 * `?dashboards=system`: what the hub tells the tile of the administrators. `&sys=refused`: a
 * person who is no administrator; `&sys=away`: no answer; `&sys=fine`: nothing to see.
 */
function systemTold<T>(fine: (now: number) => T, usual: (now: number) => T): unknown {
  const wanted = new URLSearchParams(window.location.search).get('sys')
  if (wanted === 'refused') return { status: 'refused', reason: 'not-admin' }
  if (wanted === 'away') return { __error: 'no answer' }
  return (wanted === 'fine' ? fine : usual)(Date.now())
}

/** What the sensors of the large readings measure (`?dashboards=readings`). */
const DAMP = new Set([171, 179])
const percent = {
  ...series,
  key: 'cap:humidity-sensor.humidity',
  unit: '%',
  displayName: 'Humidity',
}
/** Measured now and then, and not at all for some hours: no value is held in between. */
const measured = { ...percent, key: 'addon:demo/humidity', source: 'addon' }

/** A sensor with a battery keeps it too; a door keeps nothing else, or nothing at all. */
const charge = { ...percent, key: 'cap:battery.level', displayName: 'Battery level' }

const measuredByThermostat = { ...series, key: 'cap:climate-control.currentTemp' }

function listSeries({ deviceId }: { readonly deviceId: number }): unknown {
  const failed = failedAs()
  if (failed) return failed
  if (isComplete()) return keptOf(deviceId)
  if (deviceId === 170) return [charge, series]
  if (deviceId === 181) return [charge]
  if (deviceId === 182 || deviceId === 262) return []
  if (deviceId === 243) return [measuredByThermostat]
  return [deviceId === 179 ? measured : DAMP.has(deviceId) ? percent : series]
}

/** `?status=denied|failed|pending`: what the hub answers in place of a state, a day or a forecast. */
function failedAs(): object | null {
  const wanted = new URLSearchParams(window.location.search).get('status')
  if (wanted === 'pending') return { __hang: true }
  if (wanted === 'failed') return { __error: 'no answer' }
  if (wanted === 'denied') return { __error: 'not for this person', __code: 'FORBIDDEN' }
  return null
}

interface ReadDayInput extends ReadManyInput {
  readonly key: string
  readonly deviceId: number
}

function readDay(input: ReadDayInput): unknown {
  if (isComplete()) return dayKept(input)
  const { deviceId, from } = input
  if (!DAMP.has(deviceId)) return dayOf(input)
  const isMissing = (t: number): boolean =>
    deviceId === 179 && t > from + 14 * HOUR_MS && t < from + 18 * HOUR_MS
  const valueAt = (t: number): number | null => (isMissing(t) ? null : damp(t, from))
  // A measured series comes in buckets of five minutes: a missing one is a hole.
  return deviceId === 179
    ? { ...dayOf(input, valueAt, 5 * 60_000), resolution: '5m' }
    : dayOf(input, valueAt)
}

/** The home, a house whose forecast is old, a place of somebody else and one that was removed. */
function forecast({ placeId }: { readonly placeId: string }): unknown {
  const failed = failedAs()
  if (failed) return failed
  if (placeId === 'p-lake') {
    const old = { ...forecastAt(Date.now(), PLACE_HOUSE), ageMs: 8 * HOUR_MS }
    // As long as the names of the real sources are.
    const credit = { ...old.source.credit, shortText: 'Long-Source.com' }
    return { ...old, source: { ...old.source, credit } }
  }
  if (placeId === 'p-own') {
    // A short forecast nobody read again: its two hours are over.
    const past = forecastAt(Date.now() - 3 * HOUR_MS, PLACE_MINE)
    const hourly = past.forecast.hourly?.slice(0, 2) ?? []
    return { ...past, ageMs: 3 * HOUR_MS, forecast: { ...past.forecast, hourly } }
  }
  if (placeId === 'p-gone') return { state: 'place-removed' }
  if (placeId === 'p-other') {
    return { state: 'unavailable', reason: 'place-not-found', refreshFailure: null }
  }
  return forecastAt(Date.now())
}

function dayOf(
  { from, to }: ReadManyInput,
  valueAt: (t: number) => number | null = degrees,
  stepMs = STEP_MS,
) {
  const count = Math.floor((to - from) / stepMs)
  const points = Array.from({ length: count }, (_, i) => {
    const t = from + i * stepMs
    const v = valueAt(t)
    return v === null ? null : { t, count: 1, min: v, max: v, mean: v, twMean: v, last: v }
  }).filter((point) => point !== null)
  return { resolution: 'raw', series: [{ scope: '', points, before: null }] }
}

const CODE_PANEL = {
  state: 'disarmed',
  availableModes: ['home', 'away', 'night'],
  codeRequired: true,
  lastChangedAt: 0,
}

/** What only the state of a capability says. */
const statusOf = ({ deviceId }: { readonly deviceId: number }): unknown =>
  failedAs() ??
  (isComplete() && deviceId === 269 ? ENERGY_STATUS : null) ??
  (deviceId === 161 ? CODE_PANEL : null) ??
  LARGE_STATUS.get(deviceId) ??
  STYLE_STATUS.get(deviceId) ??
  READING_STATUS.get(deviceId) ??
  null

interface SearchInput {
  readonly ids?: readonly number[]
  readonly types?: readonly string[]
  readonly text?: string
  readonly requires?: object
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
  device(124, 'Appliance', 'container', 'Study'),
]

/** What the picker of a reading finds: a plug with one, a meter with two. */
const watts = (id: number, name: string, location: string, reading: string) => ({
  ...device(id, name, 'switch', location),
  values: [
    { cap: 'power-meter', path: 'power', label: 'Power', reading, unit: 'W', quantity: 'power' },
  ],
})
const READINGS = [
  watts(161, 'Oven', 'Kitchen', '900'),
  watts(162, 'Washing machine', 'Hall', '340'),
  watts(163, 'Dishwasher', 'Kitchen', '520'),
  watts(164, 'Boiler', 'Hall', '80'),
]
const dashboardsAsked = () => new URLSearchParams(window.location.search).get('dashboards')
const isComplete = (): boolean => dashboardsAsked() === 'complete'
const isStyles = (): boolean => dashboardsAsked() === 'styles' || isComplete()

/** The page of the styles is of devices of its own. */
const STYLE_DEVICES = isStyles()
  ? STYLE_TILES.map(({ authority, name, kind }) => device(authority, name, kind, 'Hall'))
  : []
/** `?dashboards=extras`: the devices of that page can be picked, for a chip or a second value. */
const EXTRAS_DEVICES =
  new URLSearchParams(window.location.search).get('dashboards') === 'extras'
    ? EXTRAS_TILES.map(({ authority, name, kind }) => device(authority, name, kind, 'Hall'))
    : []
const ALL_DEVICES = [...DEVICES, ...READINGS, ...STYLE_DEVICES, ...EXTRAS_DEVICES]

function search({ ids, types, text = '', requires }: SearchInput) {
  const items = (requires === undefined ? ALL_DEVICES : READINGS).filter(
    ({ id, name, type }) =>
      (ids?.includes(id) ?? true) &&
      (types?.includes(type) ?? true) &&
      name.toLowerCase().includes(text.toLowerCase()),
  )
  return {
    items,
    nextCursor: null,
    total: items.length,
    compatibleTotal: items.length,
    fleetTotal: ALL_DEVICES.length,
    hiddenIncompatible: 0,
    facets: { locations: [], integrations: [], types: [] },
    suggested: [],
    missingIds: (ids ?? []).filter((id) => !ALL_DEVICES.some((one) => one.id === id)),
  }
}

const ROOMS = {
  cameras: [101],
  devices: [111, 112, 113, 114, 115, 116, 117, 123],
  locations: [
    { id: 'living', name: 'Living room', icon: 'sofa', deviceIds: [111, 112, 113, 114, 115] },
    { id: 'hall', name: 'Hall', icon: 'door-open', deviceIds: [101, 116] },
    { id: 'kitchen', name: 'Kitchen', icon: 'utensils', deviceIds: [117, 123] },
    { id: 'study', name: 'Study', icon: 'lamp-desk', deviceIds: [124] },
  ],
  containers: [{ id: 124, primaryChildId: 125, childIds: [125, 126] }],
}

/** An appliance made of two devices: its tile is that of the main one, under the name of the whole. */
const APPLIANCE: readonly (readonly [number, DeviceTile])[] = [
  [124, { ...thermostat(124, 'heating', 'Appliance'), ref: { kind: 'device', deviceId: 125 } }],
  [125, thermostat(125, 'heating', 'Cooling')],
]

/** The pages with rooms on them: that of the rooms, and that of every widget. */
const ROOM_PAGES: ReadonlySet<string | null> = new Set(['rooms', 'catalogue'])
const isRooms = (): boolean =>
  ROOM_PAGES.has(new URLSearchParams(window.location.search).get('dashboards'))

/** Who is of the house; the other pages ask for no such list. */
const household = (): object | null =>
  isRooms()
    ? (failedAs() ??
      PEOPLE_TILES.map(({ authority, name }) => ({
        ...(DEMO_PHONES.has(authority) ? phoneOf(authority) : trackerOf(authority)),
        name,
        stableId: `p${authority}`,
        addonId: 'demo',
        location: null,
        parentDeviceId: null,
        online: true,
        features: [],
      })))
    : null

const sectionsOf = (): object => (isRooms() || isStyles() ? ROOM_SECTIONS : ROOMS)

/**
 * `?rooms=late`: the rooms are not read the first time. Once somebody asks again they are, and the
 * tiles of their devices stay on their way.
 */
const isLate = (): boolean => new URLSearchParams(window.location.search).get('rooms') === 'late'
let askedRooms = false
function listSections(): object {
  const isFirst = !askedRooms
  askedRooms = true
  if (isLate() && isFirst) return { __error: 'no answer' }
  return failedAs() ?? sectionsOf()
}

/** The language of the person: `?lang=it`. */
const languageAsked = () => new URLSearchParams(window.location.search).get('lang')

/** The hub writes a number in the language of who reads it; the demo tiles hold it in English. */
const inOwnNumbers = (words: TileText): TileText =>
  languageAsked() === 'it' ? { ...words, text: words.text.replace(/(\d)\.(\d)/g, '$1,$2') } : words
const asHubWrites = (tile: DeviceTile): DeviceTile => ({
  ...tile,
  stateText: inOwnNumbers(tile.stateText),
  value: tile.value && inOwnNumbers(tile.value),
})

function tileOf(deviceId: number): DeviceTile | null {
  const tile = TILES.get(deviceId)
  return tile ? (isComplete() ? tile : asHubWrites(tile)) : null
}

function getTiles({ deviceIds }: { readonly deviceIds: readonly number[] }): object {
  if (isLate() && deviceIds.includes(202)) return { __hang: true }
  return {
    unchanged: false,
    revision: 'r1',
    tiles: deviceIds.map(tileOf),
  }
}

const AREAS = ROOMS.locations.map(({ id, name, icon }) => ({
  id,
  name,
  icon,
  type: 'room',
  parentId: null,
}))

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

type Texts = Readonly<Record<string, string>>
const textsIn = (en: Texts, it: Texts): Texts =>
  document.documentElement.lang === 'it' ? { ...en, ...it } : en

/** What a workspace addon declares, translated and stamped as the hub does it. */
const listedOf = (addonId: string, texts: Texts, widgets: readonly WidgetMetadata[]) =>
  widgets.map((one) => ({
    ...one,
    label: texts[`widget.${one.stableId}.label`] ?? one.label,
    description: texts[`widget.${one.stableId}.description`] ?? one.description,
    addonId,
    bundleUrl: `/api/addon-widgets/${addonId}/remoteEntry.js`,
  }))

const ANALYTICS = await createAnalyticsWidgetsProvider().listWidgets()

const widgetsAsked = () => new URLSearchParams(window.location.search).get('widgets')

/** `?widgets=none`, `failed` or `pending`: the answers without a list; `starting`, `stopped`: an addon that is not up. */
function listWidgets(): unknown {
  const wanted = widgetsAsked()
  switch (wanted) {
    case 'none':
      return []
    case 'failed':
      return { __error: 'no answer' }
    case 'pending':
      return { __hang: true }
    default:
      return [
        ...(wanted === 'starting' || wanted === 'stopped' ? [] : ADDON_WIDGETS),
        ...listedOf('pipeline-analytics', textsIn(analyticsEn, analyticsIt), ANALYTICS),
        ...listedOf('stream-broker', textsIn(brokerEn, brokerIt), streamBrokerWidgets),
      ]
  }
}

const addonNames = () =>
  [
    ['demo', 'Demo'],
    ['pipeline-analytics', textsIn(analyticsEn, analyticsIt)['manifest.pipeline-analytics.name']],
    ['stream-broker', textsIn(brokerEn, brokerIt)['manifest.stream-broker.name']],
  ].map(([id, name]) => ({
    manifest: { id, name },
    source: 'installed',
    process: { mode: 'forked', state: (id === 'demo' && widgetsAsked()) || 'running' },
  }))

/** `value-bar-check.ts` reads here what the page asked devices for. */
const ran = (input: unknown): object => {
  const asked: unknown = Reflect.get(window, '__commands')
  Reflect.set(window, '__commands', [...(Array.isArray(asked) ? asked : []), input])
  return { status: 'ok', pending: false }
}

/** The page of the whole cards has devices as the hub describes them, in the language of the page. */
const WHOLE = isComplete() ? cardDetails(languageAsked() ?? 'en') : []

/** What a press on a device opens for who is not an administrator (`?as=person&detail=<id>`). */
const DETAILS = new Map([
  [101, detailOf(camera(101))],
  [111, lampDetail(111, 'Sofa lamp')],
  [112, garageDetail(112)],
  [116, lockDetail(116)],
  [117, lampViewOnly(117)],
  [122, offlineDetail(122)],
  // `?dashboards=large`: an alarm that asks for a code, and a player with a remote.
  [161, detailOf(alarmWithCode(161))],
  [144, detailOf(playerPlaying(144, 'Kitchen'))],
  ...[...LARGE_DETAILS, ...STYLE_DETAILS].map((detail) => [detail.tile.authority, detail] as const),
  ...WHOLE.map((detail) => [detail.tile.authority, detail] as const),
])

const TILES = new Map([
  ...DEMO_TILES,
  ...APPLIANCE,
  ...[
    ...LARGE_TILES,
    ...STYLE_TILES,
    ...READING_TILES,
    ...ROOM_TILES,
    ...PEOPLE_TILES,
    ...EXTRAS_TILES,
  ].map((tile) => [tile.authority, tile] as const),
  ...WHOLE.map(({ tile }) => [tile.authority, tile] as const),
])

/** The remote of the area of the remotes, on whatever player is asked for. */
const REMOTE_HANDLERS = Object.fromEntries(
  [
    'remote.getLayout',
    'remote.getAssumedStatus',
    'mediaPlayerCommands.describe',
    'mut:remote.sendCommand',
    'mut:remote.sendMediaCommand',
  ].map((method) => [method, remote.handlers[method]]),
)

/** `?dashboards=extras`: a remote with every key a tile draws, on the player of that page. */
const TILE_KEYS = [
  'power',
  'home',
  'volume_up',
  'volume_down',
  'channel_up',
  'channel_down',
  'up',
  'down',
  'left',
  'right',
  'ok',
]
const ofExtras = ({ deviceId }: { readonly deviceId?: number }): boolean =>
  dashboardsAsked() === 'extras' && deviceId === EXTRAS_PLAYER
const answerOf = (method: string, input: { readonly deviceId?: number }): unknown => {
  const usual = REMOTE_HANDLERS[method]
  return typeof usual === 'function' ? usual(input) : usual
}
const EXTRAS_HANDLERS = {
  'remote.getLayout': (input: { readonly deviceId?: number }) =>
    ofExtras(input)
      ? { columns: 4, rows: 3, buttons: TILE_KEYS.map((role) => ({ id: role, role })) }
      : answerOf('remote.getLayout', input),
  'mediaPlayerCommands.describe': (input: { readonly deviceId?: number }) =>
    ofExtras(input)
      ? {
          power: 'toggle',
          sources: [],
          roles: TILE_KEYS.map((role) => ({ role, resolution: 'native', label: role })),
        }
      : answerOf('mediaPlayerCommands.describe', input),
  // The charge a chip shows: the number the hub has, and none for a device without a battery.
  'deviceTiles.readValues': ({
    items,
  }: {
    readonly items: readonly { readonly deviceId: number }[]
  }) => {
    if (dashboardsAsked() !== 'extras') return { __error: 'no answer' }
    return {
      items: items.map(({ deviceId }) => {
        const value = EXTRAS_BATTERIES.get(deviceId) ?? null
        return {
          value,
          quantity: value === null ? null : 'battery',
          display: value === null ? null : { unit: '%', precision: 0 },
        }
      }),
    }
  },
}

/** The automatic widgets were answered once (`?auto=stale`). */
let answered = false

export default defineFixtures({
  area: 'dashboards',
  description: 'Dashboards: a home with every core widget, and a page with what has no state',
  handlers: {
    ...CARD_HANDLERS,
    'auth.me': () => ({
      id: 'u-admin',
      username: 'admin',
      isAdmin: true,
      language: languageAsked(),
    }),
    'addonWidgets.listWidgets': listWidgets,
    'addons.list': addonNames,
    'deviceTiles.getTiles': getTiles,
    'deviceTiles.getDeviceAttention': (input: DemoAttentionInput) =>
      demoAttention(input, Date.now()),
    'consumables.reset': () => ({ success: true }),
    'deviceTiles.getSystemSummary': () => systemTold(systemFine, systemSummary),
    'deviceTiles.getClusterSummary': () => systemTold(clusterSummary, clusterSummary),
    'deviceTiles.getRecordingSummary': () => systemTold(recordingSummary, recordingSummary),
    // `?auto=old`: a hub that does not know the question; `?auto=failed`: no answer;
    // `?auto=stale`: one answer, and none after it.
    'deviceTiles.resolveWidgets': ({ items }: { readonly items: readonly ResolveWidgetItem[] }) => {
      const wanted = new URLSearchParams(window.location.search).get('auto')
      if (wanted === 'old') {
        return { __error: 'No procedure found on path "deviceTiles.resolveWidgets"' }
      }
      if (wanted === 'failed') return { __error: 'no answer' }
      if (wanted === 'stale' && answered) return { __error: 'no answer' }
      answered = true
      return { unchanged: false, revision: 'r1', widgets: items.map(demoAnswerOf), watch: [] }
    },
    'deviceManager.listAreas': AREAS,
    'deviceTiles.listSections': listSections,
    'deviceManager.search': search,
    'deviceManager.listAll': household,
    'places.list': [HOUSE_PLACE],
    'presence.getStatus': ({ deviceId }: { readonly deviceId: number }) =>
      personStatus(deviceId, Date.now()),
    // A camera with no stream: the live view opens, and stays without a picture.
    'webrtcSession.listStreams': [],
    'turnProvider.getTurnServers': [],
    'mut:deviceTiles.run': ran,
    'mut:deviceTiles.runControl': ran,
    // Every code is a wrong one.
    'mut:alarmPanel.arm': { __error: 'refused', __code: 'INTERNAL_SERVER_ERROR' },
    'mut:alarmPanel.disarm': { __error: 'refused', __code: 'INTERNAL_SERVER_ERROR' },
    ...REMOTE_HANDLERS,
    ...EXTRAS_HANDLERS,
    'deviceHistory.listSeries': listSeries,
    'deviceTiles.getDetail': ({ deviceId }: { readonly deviceId: number }) => {
      if (deviceId === 120) return { __hang: true }
      if (deviceId === 121) return { __error: 'no answer' }
      const detail = DETAILS.get(deviceId)
      // What the hub answers of a device that is not shared with the person.
      if (!detail) return { __error: 'not shared with this user', __code: 'FORBIDDEN' }
      return { unchanged: false, revision: 'r1', detail }
    },
    'alarmPanel.getStatus': statusOf,
    'mediaPlayer.getStatus': statusOf,
    'battery.getStatus': statusOf,
    'energySystem.getStatus': statusOf,
    'heatPumpStatus.getStatus': statusOf,
    'coreBlocks.getCapLinks': ({ deviceId }: { readonly deviceId: number }) => ({
      status: 'ok',
      links: deviceId === 177 ? [HEAT_PUMP_LINK] : [],
    }),
    'weatherForecast.getForecast': forecast,
    'weatherForecast.listPlaces': [...PLACES],
    'deviceHistory.query': readDay,
    'deviceHistory.queryMany': (input: ReadManyInput) => ({
      results: [{ ok: true, result: dayOf(input) }],
    }),
  },
})
