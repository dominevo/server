/**
 * The devices table with every kind of row whose controls are long: a dimmer, a fan with
 * speed and modes, a thermostat with a radiator valve, an air conditioner, a media player,
 * a vacuum, a cover, a lock that also opens the door, an alarm, a pan/tilt camera on
 * battery, a number and a choice, next to a plain sensor (planning#1567). One long control
 * must not take width from the other rows. Invented data.
 * `--fixtures devices-controls-width --route /devices`.
 */
import { defineFixtures } from './_define'
import sensorCard from './sensor-card'

const h: Readonly<Record<string, unknown>> = sensorCard.handlers
const call = (path: string, i: unknown): unknown => {
  const handler = h[path]
  return typeof handler === 'function' ? Reflect.apply(handler, undefined, [i]) : handler
}

const SINCE = 1_700_000_000_000

interface Row {
  readonly id: number
  readonly name: string
  readonly type: string
  readonly role?: string
  readonly features?: readonly string[]
  /** Cap name to its slice, as the snapshot carries it. */
  readonly slices: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

const climate = (mode: string, target: number, currentTemp: number, modes: readonly string[]) => ({
  mode,
  action: 'heating',
  availableModes: modes,
  fanMode: 'auto',
  availableFanModes: ['auto', 'low', 'high'],
  preset: '',
  availablePresets: [],
  target,
  targetHigh: null,
  targetLow: null,
  targetHumidity: null,
  currentTemp,
  currentHumidity: 51,
  swingVertical: null,
  swingHorizontal: null,
  minTemp: 5,
  maxTemp: 30,
})

const ROWS: readonly Row[] = [
  {
    id: 970,
    name: 'Dining table pendant lamp',
    type: 'light',
    slices: {
      switch: { on: true, lastChangedAt: SINCE },
      brightness: { level: 70, lastChangedAt: SINCE },
    },
  },
  {
    id: 971,
    name: 'Study ceiling fan with summer mode',
    type: 'fan',
    features: ['fan-speed', 'fan-preset'],
    slices: {
      switch: { on: true, lastChangedAt: SINCE },
      'fan-control': {
        speed: 88,
        preset: 'natural breeze',
        availablePresets: ['normal', 'sleep', 'natural breeze'],
        percentageStep: 1,
        oscillating: false,
      },
    },
  },
  {
    id: 972,
    name: 'Guest bedroom radiator thermostat',
    type: 'climate',
    role: 'climate-thermostat',
    slices: {
      'climate-control': climate('heat_cool', 21.5, 20.4, ['off', 'auto', 'heat', 'heat_cool']),
      'heating-valve': { position: 62, lastFetchedAt: SINCE },
    },
  },
  {
    id: 973,
    name: 'Living room air conditioner',
    type: 'climate',
    slices: {
      'climate-control': climate('fan_only', 23.5, 24.6, ['off', 'cool', 'dry', 'fan_only']),
    },
  },
  {
    id: 974,
    name: 'Kitchen speaker',
    type: 'media-player',
    slices: {
      'media-player': {
        state: 'playing',
        stateSource: 'reported',
        assumedFields: [],
        volumeLevel: 35,
        isMuted: false,
        source: 'Radio',
        availableSources: ['Radio', 'Line in'],
        sources: [],
        keys: [],
        currentMedia: null,
        shuffle: null,
        repeat: null,
      },
    },
  },
  {
    id: 975,
    name: 'Ground floor robot vacuum',
    type: 'vacuum',
    slices: {
      'vacuum-control': {
        state: 'cleaning',
        batteryLevel: 100,
        fanSpeed: null,
        availableFanSpeeds: [],
        progress: null,
        errorCode: null,
        errorLabel: null,
        lastChangedAt: SINCE,
      },
    },
  },
  {
    id: 976,
    name: 'Bedroom roller shutter',
    type: 'cover',
    slices: { cover: { state: 'open', position: 100, tiltPosition: null, lastChangedAt: SINCE } },
  },
  {
    // Asks before it opens: a press on its Open button draws the question.
    id: 980,
    name: 'Garage door',
    type: 'cover',
    role: 'cover-garage',
    slices: { cover: { state: 'closed', position: 0, tiltPosition: null, lastChangedAt: SINCE } },
  },
  {
    id: 977,
    name: 'Front door lock',
    type: 'lock',
    features: ['lock-open'],
    slices: { 'lock-control': { state: 'locked', lastOperation: null, lastChangedAt: SINCE } },
  },
  {
    id: 978,
    name: 'House alarm',
    type: 'alarm-panel',
    slices: {
      'alarm-panel': {
        state: 'armed_night',
        availableModes: ['home', 'away', 'night'],
        codeRequired: false,
        lastChangedAt: SINCE,
      },
    },
  },
  {
    id: 979,
    name: 'Driveway camera',
    type: 'camera',
    features: ['pan-tilt-zoom', 'rebootable', 'battery-operated', 'motion-trigger'],
    slices: {
      battery: { level: 84, charging: 'none', sleeping: false, lastUpdated: SINCE },
      'motion-trigger': { enabled: true },
    },
  },
]
const rowOf = (id: number | undefined) => ROWS.find((r) => r.id === id)

const device = (row: Row) => ({
  id: row.id,
  stableId: `width-${row.id}`,
  addonId: 'provider-homeassistant',
  type: row.type,
  name: row.name,
  location: 'Living room',
  disabled: false,
  parentDeviceId: null,
  role: row.role ?? null,
  online: true,
  probed: true,
  features: row.features ?? [],
  isCamera: row.type === 'camera',
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

/** Rows of the sensor fixture kept beside them: a reading, a number, a choice. */
const SHOWN: ReadonlySet<string> = new Set([
  'Hot water temperature',
  'Heating curve offset',
  'Hot water boost',
])

const camel = (cap: string): string => cap.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())

export default defineFixtures({
  area: 'devices-controls-width',
  description: 'Devices table: one long control of every kind, beside short ones',
  handlers: {
    ...sensorCard.handlers,
    'integrations.list': [
      {
        id: 'int_ha',
        addonId: 'provider-homeassistant',
        name: 'MQTT Discovery',
        enabled: true,
        processState: 'running',
      },
    ],
    'deviceManager.listAll': (i: unknown) => [
      ...ROWS.map(device),
      ...(call('deviceManager.listAll', i) as { name: string }[]).filter((d) => SHOWN.has(d.name)),
    ],
    'deviceManager.getDevice': (i: { deviceId?: number }) => {
      const row = rowOf(i.deviceId)
      return row === undefined ? call('deviceManager.getDevice', i) : device(row)
    },
    'deviceManager.getChildren': [],
    'deviceManager.getBindings': (i: { deviceId?: number }) => {
      const row = rowOf(i.deviceId)
      if (row === undefined) return call('deviceManager.getBindings', i)
      const extra = row.type === 'camera' ? ['ptz', 'reboot'] : []
      return {
        deviceId: row.id,
        entries: [...Object.keys(row.slices), ...extra, 'device-status'].map((capName) => ({
          capName,
          kind: 'native' as const,
          providerAddonId: 'provider-homeassistant',
          providerNodeId: 'hub',
          nativeAddonId: 'provider-homeassistant',
        })),
      }
    },
    'deviceState.getSnapshot': (i: { deviceId?: number }) => {
      const row = rowOf(i.deviceId)
      if (row === undefined) return call('deviceState.getSnapshot', i)
      return Object.fromEntries(Object.entries(row.slices).map(([cap, s]) => [camel(cap), s]))
    },
    'deviceState.getCapSlice': (i: { deviceId?: number; capName?: string }) => {
      const row = rowOf(i.deviceId)
      if (row === undefined) return call('deviceState.getCapSlice', i)
      return row.slices[i.capName ?? ''] ?? {}
    },
    'heroLayout.getRowModels': (i: { deviceIds?: readonly number[] }) =>
      (i.deviceIds ?? []).map((id) =>
        rowOf(id) === undefined
          ? (call('heroLayout.getRowModels', { ...i, deviceIds: [id] }) as unknown[])[0]
          : null,
      ),
    'tags.list': [],
    'auth.listLoginMethods': [],
  },
})
