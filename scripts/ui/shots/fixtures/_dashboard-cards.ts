/**
 * The devices behind the whole cards of the demo dashboards (`?dashboards=complete`):
 * what the hub gives an administrator for the card of a device page. The ids are those of `demo-complete`.
 */
import type { DeviceDetail } from '../../../../packages/types/src/index'
import { ENERGY_STATUS } from '../../../../packages/addon-admin-ui/src/dashboards/__fixtures__/readings'
import { wireDetail, wireHeroModel } from './_hero-wire'
import { H, NOW } from './_time'

const HOUSE = 'demo'
const CLIMATE = {
  mode: 'heat',
  availableModes: ['off', 'heat', 'cool', 'auto'],
  fanMode: 'auto',
  availableFanModes: ['auto', 'low', 'medium', 'high'],
  preset: 'comfort',
  availablePresets: ['comfort', 'eco', 'boost'],
  target: 21,
  targetHigh: null,
  targetLow: null,
  targetHumidity: null,
  currentTemp: 19.6,
  currentHumidity: 48,
  swingVertical: null,
  swingHorizontal: null,
  minTemp: 5,
  maxTemp: 30,
  tempStep: 0.5,
  lastFetchedAt: NOW,
}
const PLAYING = {
  stateSource: 'reported',
  assumedFields: [],
  volumeLevel: 35,
  isMuted: false,
  availableSources: [],
  state: 'playing',
  source: 'Radio',
  currentMedia: { type: 'music', title: 'Evening song', artist: 'The Artist' },
  position: 98_000,
  duration: 337_000,
  shuffle: true,
  repeat: 'all',
  lastChangedAt: NOW,
}

const PLAYER = ['seek', 'volume', 'mute', 'next', 'previous', 'shuffle', 'repeat'].map(
  (one) => `media-player-${one}`,
)

const FAN = {
  switch: { on: true, lastChangedAt: NOW },
  'fan-control': {
    speed: 50,
    percentageStep: 25,
    preset: '',
    availablePresets: ['Auto', 'Night', 'Boost'],
    direction: null,
    oscillating: true,
    lastChangedAt: NOW,
  },
}

interface Card {
  readonly name: string
  /** Its name on a page in Italian. */
  readonly it: string
  readonly type: string
  readonly role?: string
  readonly online?: boolean
  readonly features?: readonly string[]
  /** The state of each capability it has. */
  readonly caps: Readonly<Record<string, object>>
}

/** It goes off by itself. */
const RUN = {
  activeUntil: NOW + 25 * 60_000,
  requestedBy: 'operator',
  quickRun: { duration: 25, unit: 'min' },
  lastFetchedAt: NOW,
}

const chargeAt = (level: number) => ({
  level,
  charging: 'none',
  sleeping: false,
  lastUpdated: NOW,
})

const lamp = (level: number) => ({
  switch: { on: true, lastChangedAt: NOW },
  brightness: { level, lastChangedAt: NOW },
})

const WORKLOAD = {
  state: 'running',
  since: NOW - 3 * 24 * H,
  hostDeviceId: null,
  image: 'ghcr.io/example/media-server:1.40',
  os: null,
  version: '1.40.2',
  autostart: true,
  resources: {
    cpuPercent: 23.4,
    memoryUsedBytes: 6_442_450_944,
    memoryPercent: 75,
    memoryLimitBytes: 8_589_934_592,
    vcpus: 4,
    diskUsedBytes: null,
    diskTotalBytes: null,
    netRxKbps: 1840,
    netTxKbps: 312,
    load1: null,
    temperature: null,
  },
  ports: [],
  addresses: ['192.0.2.41'],
  updateAvailable: false,
  lastFetchedAt: NOW,
}
const WORKLOAD_OPTIONS = {
  supportsStart: true,
  supportsStop: true,
  supportsRestart: true,
  supportsPause: true,
  supportsForceStop: false,
  hasResources: true,
  hasPorts: false,
  hasAddresses: true,
  hasAutostart: true,
  hasUpdateCheck: true,
}

/** What the detail of the hub has fewer commands of than their card. */
const WITH_MORE: readonly (readonly [number, Card])[] = [
  [
    274,
    {
      name: 'Media server',
      it: 'Server multimediale',
      type: 'workload',
      role: 'app-container',
      caps: { workload: WORKLOAD },
    },
  ],
  [
    275,
    { name: 'Bridge', it: 'Ponte', type: 'gateway', caps: { reboot: {}, 'device-admin-link': {} } },
  ],
  [
    276,
    {
      name: 'Family phones',
      it: 'Telefoni',
      type: 'notifier',
      caps: {
        notifier: {
          lastSentAt: NOW - H,
          lastError: null,
          queueDepth: 0,
          supports: {
            image: true,
            priority: false,
            data: false,
            actions: false,
            recipients: false,
          },
        },
      },
    },
  ],
  [
    277,
    {
      name: 'Feeder',
      it: 'Mangiatoia',
      type: 'pet-feeder',
      caps: {
        'pet-feeder': {
          foodLevel: 70,
          bowlFood: null,
          eating: false,
          supportsMarkRefilled: true,
          food1: null,
          food2: null,
          lowFood: false,
          batteryPower: null,
          powerSource: 'mains',
          desiccantLeftDays: 12,
          feeding: false,
          status: 'normal',
          error: null,
          errorCode: null,
          isDualHopper: false,
          childLock: false,
          indicatorLight: true,
          feedSound: true,
          volume: 5,
          lastFeedGrams: 20,
          lastFeedHopper1: null,
          lastFeedHopper2: null,
          lastFetchedAt: NOW,
        },
      },
    },
  ],
  [
    278,
    {
      name: 'Fountain',
      it: 'Fontanella',
      type: 'pet-fountain',
      caps: {
        'pet-fountain': {
          waterLevel: 64,
          waterVolume: 1.2,
          empty: false,
          pumpRunning: true,
          error: null,
          lastFetchedAt: NOW,
        },
        'pump-cycle': { enabled: true, onTime: 900, offTime: 1800, lastFetchedAt: NOW },
      },
    },
  ],
  [
    279,
    {
      name: 'Bedroom',
      it: 'Camera',
      type: 'climate',
      role: 'climate-thermostat',
      caps: {
        'climate-control': {
          ...CLIMATE,
          mode: 'heat_cool',
          availableModes: ['off', 'heat', 'cool', 'heat_cool'],
          target: null,
          targetLow: 19,
          targetHigh: 24,
        },
      },
    },
  ],
]

const CARDS: ReadonlyMap<number, Card> = new Map<number, Card>([
  ...WITH_MORE,
  // The first light of the picker.
  [111, { name: 'Sofa lamp', it: 'Lampada divano', type: 'light', caps: lamp(70) }],
  [
    240,
    {
      name: 'Lamp',
      it: 'Lampada',
      type: 'light',
      features: ['light-color-mired', 'light-color-rgb', 'light-color-hsv'],
      caps: {
        ...lamp(60),
        'timed-run': RUN,
        color: { mode: 'mired', colorTemperature: 260, lastChangedAt: NOW },
      },
    },
  ],
  [
    241,
    {
      name: 'Blind',
      it: 'Tapparella',
      type: 'cover',
      features: ['cover-tilt', 'cover-positionable', 'cover-stoppable'],
      caps: { cover: coverAt('open', 60, 40) },
    },
  ],
  [
    242,
    {
      name: 'Fan',
      it: 'Ventilatore',
      type: 'fan',
      caps: FAN,
    },
  ],
  [
    243,
    {
      name: 'Living room',
      it: 'Soggiorno',
      type: 'climate',
      role: 'climate-thermostat',
      caps: { 'climate-control': CLIMATE },
    },
  ],
  [
    244,
    {
      name: 'Front door',
      it: "Porta d'ingresso",
      type: 'lock',
      features: ['lock-open'],
      caps: {
        'lock-control': { state: 'locked', lastChangedAt: NOW - 2 * H },
        battery: chargeAt(61),
      },
    },
  ],
  [
    246,
    {
      name: 'Good night',
      it: 'Buonanotte',
      type: 'script',
      caps: {
        'script-runner': {
          isRunning: false,
          lastRunAt: NOW - 11 * H,
          lastRunSuccess: true,
          lastError: null,
          lastChangedAt: NOW,
        },
      },
    },
  ],
  [
    247,
    {
      name: 'Alarm',
      it: 'Allarme',
      type: 'alarm-panel',
      caps: { 'alarm-panel': alarmAt('armed_home', 3) },
    },
  ],
  [
    248,
    {
      name: 'Alarm',
      it: 'Allarme',
      type: 'alarm-panel',
      caps: { 'alarm-panel': alarmAt('armed_vacation', 5) },
    },
  ],
  [
    249,
    {
      name: 'Kitchen speaker',
      it: 'Cassa cucina',
      type: 'media-player',
      features: PLAYER,
      caps: { 'media-player': PLAYING },
    },
  ],
  [
    250,
    {
      name: 'Bathroom',
      it: 'Bagno',
      type: 'sensor',
      role: 'temperature-sensor',
      caps: {
        'temperature-sensor': { temperature: 21.4, lastFetchedAt: NOW },
        'humidity-sensor': { humidity: 58, lastFetchedAt: NOW },
        battery: chargeAt(82),
      },
    },
  ],
  [252, { name: 'Fan', it: 'Ventilatore', type: 'fan', online: false, caps: FAN }],
  [
    267,
    {
      name: 'Garage door',
      it: 'Garage',
      type: 'cover',
      role: 'cover-garage',
      caps: { cover: coverAt('closed', 0) },
    },
  ],
  [
    268,
    {
      name: 'Dishwasher',
      it: 'Lavastoviglie',
      type: 'dishwasher',
      caps: {
        dishwasher: {
          availability: 'available',
          state: 'running',
          operationState: 'Run',
          program: 'Eco 50°',
          selectedProgram: 'Eco 50°',
          availablePrograms: ['Eco 50°'],
          remaining: 72 * 60,
          delayedStart: null,
          progress: 30,
          doorOpen: false,
          doorLocked: true,
          remoteStartAllowed: true,
          remoteControlActive: true,
          localControlActive: false,
          powerOn: true,
          powerState: 'On',
          filterCleaningDue: null,
          machineCareDue: null,
          machineCareRemainingRuns: null,
          halfLoad: null,
          hygienePlus: null,
          extraDry: null,
          intensiveZone: null,
          varioSpeedPlus: null,
          childLock: null,
          activeEvents: [],
          errorCode: null,
          errorLabel: null,
          lastFetchedAt: NOW,
        },
        'power-meter': { power: 1900, lastFetchedAt: NOW },
      },
    },
  ],
  [
    269,
    { name: 'House', it: 'Casa', type: 'energy-system', caps: { 'energy-system': ENERGY_STATUS } },
  ],
  [
    270,
    {
      name: 'Outside',
      it: 'Esterno',
      type: 'weather',
      caps: {
        weather: {
          condition: 'partlycloudy',
          temperature: 17.8,
          humidity: 62,
          pressure: 1013,
          windSpeed: 12,
          windBearing: 45,
          lastFetchedAt: NOW,
        },
      },
    },
  ],
  [
    271,
    {
      name: 'Heater',
      it: 'Stufa',
      type: 'switch',
      role: 'switch-heater',
      caps: {
        switch: { on: true, lastChangedAt: NOW },
        'timed-run': RUN,
        'power-meter': { power: 1180, energy: 2.1, lastFetchedAt: NOW },
      },
    },
  ],
  [
    272,
    {
      name: 'Robot',
      it: 'Robot',
      type: 'vacuum',
      caps: {
        'vacuum-control': {
          state: 'cleaning',
          fanSpeed: 'Turbo',
          availableFanSpeeds: ['Quiet', 'Standard', 'Turbo'],
          batteryLevel: 64,
          progress: null,
          errorCode: null,
          errorLabel: null,
          lastChangedAt: NOW - 2 * H,
        },
      },
    },
  ],
  [
    273,
    {
      name: 'Window',
      it: 'Finestra',
      type: 'sensor',
      role: 'contact-sensor',
      caps: {
        contact: { entryOpen: false, lastChangedAt: NOW },
        battery: chargeAt(91),
      },
    },
  ],
])

function coverAt(state: string, position: number, tiltPosition: number | null = null): object {
  return { state, position, tiltPosition, lastChangedAt: NOW }
}

function alarmAt(state: string, modes: number): object {
  return {
    state,
    targetMode: null,
    availableModes: ['home', 'away', 'night', 'vacation', 'custom_bypass'].slice(0, modes),
    codeRequired: false,
    lastChangedAt: NOW - 7 * H,
  }
}

interface Asked {
  readonly deviceId: number
  readonly capName?: string
}

function deviceOf(id: number, { name, type, role, online = true, features = [] }: Card): object {
  return {
    id,
    stableId: `demo-${id}`,
    addonId: HOUSE,
    type,
    name,
    location: 'Hall',
    disabled: false,
    parentDeviceId: null,
    role: role ?? null,
    online,
    probed: true,
    features,
    isCamera: false,
    config: {},
    secretConfigPaths: [],
    metadata: {},
  }
}

const slicesOf = (id: number): Readonly<Record<string, object>> => {
  const card = CARDS.get(id)
  if (!card) return {}
  return { ...card.caps, 'device-status': { online: card.online ?? true, lastChangedAt: NOW } }
}

/** The hub's own builder: a reading is drawn from what it says. */
function modelOf(id: number): object | null {
  const card = CARDS.get(id)
  if (!card) return null
  const { type, role = null, name, online = true, features = [] } = card
  return wireHeroModel({
    device: { id, type, role, name, online, integration: 'Demo' },
    caps: Object.keys(slicesOf(id)),
    features: [...features],
    slices: slicesOf(id),
    now: NOW,
    remoteCommands: null,
    access: { canActuate: true },
  })
}

/** What a card shows of each device, in the language of the page. */
export function cardDetails(locale: string): readonly DeviceDetail[] {
  return [...CARDS].map(([id, { it, name, type, role = null, online = true, features = [] }]) =>
    wireDetail(
      {
        device: { id, type, role, name: locale === 'it' ? it : name, online, integration: null },
        caps: Object.keys(slicesOf(id)),
        features: [...features],
        slices: slicesOf(id),
        now: NOW,
        remoteCommands: null,
        access: { canActuate: true },
      },
      locale,
    ),
  )
}

interface Kept {
  readonly key: string
  readonly kind: 'gauge' | 'boolean' | 'enum'
  readonly unit?: string
  readonly displayName: string
  /** At an hour of the day that ends now. */
  readonly at: (hour: number) => number | string
}

const gauge = (key: string, unit: string, displayName: string, at: Kept['at']): Kept => ({
  key: `cap:${key}`,
  kind: 'gauge',
  unit,
  displayName,
  at,
})
const states = (key: string, displayName: string, at: Kept['at']): Kept => ({
  key: `cap:${key}`,
  kind: 'enum',
  displayName,
  at,
})
const onOff = (key: string, displayName: string, at: (hour: number) => boolean): Kept => ({
  key: `cap:${key}`,
  kind: 'boolean',
  displayName,
  at: (hour) => (at(hour) ? 1 : 0),
})
const wave = (hour: number, middle: number, swing: number): number =>
  Math.round((middle + swing * Math.sin(((hour - 9) / 24) * Math.PI * 2)) * 10) / 10
const between = (hour: number, from: number, to: number): boolean => hour >= from && hour < to
const isEvening = (hour: number): boolean => between(hour, 7, 13) || hour >= 21
const switched = onOff('switch.on', 'On', isEvening)

/** What the hub keeps of each: the names are those of the capabilities. */
const KEPT: ReadonlyMap<number, readonly Kept[]> = new Map([
  [240, [switched, gauge('brightness.level', '%', 'Brightness', (h) => (isEvening(h) ? 60 : 0))]],
  [241, [gauge('cover.position', '%', 'Position', (h) => (between(h, 9, 20) ? 0 : 60))]],
  [242, [switched, gauge('fan-control.speed', '%', 'Speed', (h) => (isEvening(h) ? 50 : 0))]],
  [
    243,
    [
      gauge('climate-control.currentTemp', '°C', 'Temperature', (h) => wave(h, 20.4, 0.9)),
      gauge('climate-control.currentHumidity', '%', 'Humidity', (h) => wave(h, 48, 6)),
    ],
  ],
  [
    244,
    [
      states('lock-control.state', 'Lock state', (h) =>
        between(h, 8, 9) || between(h, 18, 19.5) ? 'unlocked' : 'locked',
      ),
      gauge('battery.level', '%', 'Battery level', (h) => 64 - h / 8),
    ],
  ],
  ...[247, 248].map((id): readonly [number, readonly Kept[]] => [
    id,
    [
      states('alarm-panel.state', 'Alarm state', (h) =>
        between(h, 0, 9) ? 'disarmed' : between(h, 9, 17) ? 'armed_away' : 'armed_home',
      ),
    ],
  ]),
  [
    249,
    [
      states('media-player.state', 'Playback', (h) => (isEvening(h) ? 'playing' : 'idle')),
      gauge('media-player.volumeLevel', '%', 'Volume', () => 35),
    ],
  ],
  [
    250,
    [
      gauge('temperature-sensor.temperature', '°C', 'Temperature', (h) => wave(h, 20.9, 1.2)),
      gauge('humidity-sensor.humidity', '%', 'Humidity', (h) => wave(h, 58, 9)),
      gauge('battery.level', '%', 'Battery level', () => 82),
    ],
  ],
  [252, [switched]],
  [267, [gauge('cover.position', '%', 'Position', (h) => (between(h, 8, 8.5) ? 100 : 0))]],
  [
    268,
    [
      states('dishwasher.state', 'State', (h) => (h >= 22 ? 'running' : 'standby')),
      gauge('power-meter.power', 'W', 'Power', (h) => (h >= 22 ? 1900 : 2)),
    ],
  ],
  [
    269,
    [
      gauge('energy-system.house.powerW', 'W', 'House power', (h) => wave(h, 900, 400)),
      gauge('energy-system.solar.powerW', 'W', 'Solar power', (h) => Math.max(0, wave(h, 0, 4200))),
      gauge('energy-system.grid.powerW', 'W', 'Grid power', (h) => wave(h, 200, 900)),
    ],
  ],
  [
    270,
    [
      gauge('weather.temperature', '°C', 'Temperature', (h) => wave(h, 14, 5)),
      gauge('weather.humidity', '%', 'Humidity', (h) => wave(h, 62, 12)),
      gauge('weather.pressure', 'hPa', 'Pressure', (h) => wave(h, 1012, 2)),
    ],
  ],
  [271, [switched, gauge('power-meter.power', 'W', 'Power', (h) => (isEvening(h) ? 1180 : 0))]],
  [272, [states('vacuum-control.state', 'Activity', (h) => (h >= 23 ? 'cleaning' : 'docked'))]],
  [
    273,
    [
      onOff('contact.entryOpen', 'Contact', (h) => between(h, 7, 7.5) || between(h, 16, 18)),
      gauge('battery.level', '%', 'Battery level', () => 91),
    ],
  ],
])

export const keptOf = (deviceId: number): readonly object[] =>
  (KEPT.get(deviceId) ?? []).map(({ key, kind, unit = null, displayName }) => ({
    key,
    scope: '',
    kind,
    unit,
    values: null,
    displayName,
    source: 'cap',
  }))

interface AskedDay extends Asked {
  readonly key: string
  readonly from: number
  readonly to: number
}
const STEP = H / 4

/** The day of one of them, a point every quarter of an hour. */
export function dayKept({ deviceId, key, from, to }: AskedDay): object {
  const kept = KEPT.get(deviceId)?.find((one) => one.key === key)
  const points = Array.from({ length: Math.floor((to - from) / STEP) }, (_, at) => {
    const value = kept?.at((at * STEP) / H) ?? 0
    const isState = typeof value === 'string'
    const v = isState ? null : value
    const state = isState ? value : null
    return { t: from + at * STEP, count: 1, min: v, max: v, mean: v, twMean: v, last: v, state }
  })
  return { resolution: 'raw', series: [{ scope: '', points: kept ? points : [], before: null }] }
}

const colourOf = ({ deviceId }: Asked): object | null => slicesOf(deviceId)['color'] ?? null

export const CARD_HANDLERS = {
  'color.getStatus': colourOf,
  'workload.getOptions': WORKLOAD_OPTIONS,
  'deviceAdminLink.getAdminLink': {
    url: 'https://192.0.2.10/',
    label: 'Bridge',
    host: '192.0.2.10',
    target: 'device',
  },
  'mut:color.setColor': null,
  'deviceManager.getDevice': ({ deviceId }: Asked) => {
    const card = CARDS.get(deviceId)
    return card ? deviceOf(deviceId, card) : null
  },
  'deviceManager.getBindings': ({ deviceId }: Asked) => ({
    deviceId,
    entries: Object.keys(slicesOf(deviceId)).map((capName) => ({
      capName,
      kind: 'native',
      providerAddonId: HOUSE,
      providerNodeId: 'hub',
      nativeAddonId: HOUSE,
    })),
  }),
  'deviceState.getCapSlice': ({ deviceId, capName }: Asked) =>
    slicesOf(deviceId)[capName ?? ''] ?? null,
  'deviceState.getSnapshot': ({ deviceId }: Asked) => slicesOf(deviceId),
  'heroLayout.getHeroModel': ({ deviceId }: Asked) => modelOf(deviceId),
  'fanPresets.getPresets': [],
  'deviceManager.getChildren': [],
  'coreBlocks.getCustomization': { state: 'loaded', view: null },
  'preferences.get': { rows: [] },
  'powerSource.getStatus': {
    linked: false,
    switchDeviceId: null,
    switchName: null,
    switchOn: null,
    switchOnline: null,
    restartInProgress: false,
    offSeconds: 0,
  },
}
