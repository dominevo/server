/**
 * The devices behind the whole cards of the demo dashboards (`?dashboards=complete`):
 * what the hub gives an administrator for the card of a device page. The ids are those of `demo-complete`.
 */
import { wireHeroModel } from './_hero-wire'
import { NOW } from './_time'

const HOUSE = 'demo'
const CLIMATE = {
  mode: 'heat',
  availableModes: ['off', 'heat', 'auto'],
  fanMode: '',
  availableFanModes: [],
  preset: '',
  availablePresets: [],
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
  currentMedia: { type: 'music', title: 'Morning song', artist: 'The Example Band', album: 'Demo' },
  position: 98_000,
  duration: 337_000,
  shuffle: true,
  repeat: 'all',
  lastChangedAt: NOW,
}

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
  readonly type: string
  readonly role?: string
  readonly online?: boolean
  readonly features?: readonly string[]
  /** The state of each capability it has. */
  readonly caps: Readonly<Record<string, object>>
}

const lamp = (level: number) => ({
  switch: { on: true, lastChangedAt: NOW },
  brightness: { level, lastChangedAt: NOW },
})

const CARDS: ReadonlyMap<number, Card> = new Map<number, Card>([
  // The first light of the picker.
  [111, { name: 'Sofa lamp', type: 'light', caps: lamp(70) }],
  [
    240,
    {
      name: 'Lamp',
      type: 'light',
      features: ['light-color-mired'],
      caps: { ...lamp(60), color: { mode: 'mired', colorTemperature: 370, lastChangedAt: NOW } },
    },
  ],
  [241, { name: 'Blind', type: 'cover', caps: { cover: coverAt('open', 60) } }],
  [
    242,
    {
      name: 'Fan',
      type: 'fan',
      caps: FAN,
    },
  ],
  [
    243,
    {
      name: 'Living room',
      type: 'climate',
      role: 'climate-thermostat',
      caps: { 'climate-control': CLIMATE },
    },
  ],
  [
    244,
    {
      name: 'Front door',
      type: 'lock',
      features: ['lock-open'],
      caps: {
        'lock-control': { state: 'locked', lastChangedAt: NOW },
        battery: { level: 61, lastChangedAt: NOW },
      },
    },
  ],
  [
    246,
    {
      name: 'Good night',
      type: 'script',
      caps: {
        'script-runner': {
          isRunning: false,
          lastRunAt: NOW,
          lastRunSuccess: true,
          lastError: null,
          lastChangedAt: NOW,
        },
      },
    },
  ],
  [247, { name: 'Alarm', type: 'alarm-panel', caps: { 'alarm-panel': alarmAt('armed_home', 3) } }],
  [
    248,
    { name: 'Alarm', type: 'alarm-panel', caps: { 'alarm-panel': alarmAt('armed_vacation', 5) } },
  ],
  [249, { name: 'Kitchen speaker', type: 'media-player', caps: { 'media-player': PLAYING } }],
  [
    250,
    {
      name: 'Bathroom',
      type: 'sensor',
      role: 'temperature-sensor',
      caps: { 'temperature-sensor': { temperature: 21.4, lastFetchedAt: NOW } },
    },
  ],
  [252, { name: 'Fan', type: 'fan', online: false, caps: FAN }],
  [
    267,
    {
      name: 'Garage door',
      type: 'cover',
      role: 'cover-garage',
      caps: { cover: coverAt('closed', 0) },
    },
  ],
])

function coverAt(state: string, position: number): object {
  return { state, position, tiltPosition: null, lastChangedAt: NOW }
}

function alarmAt(state: string, modes: number): object {
  return {
    state,
    targetMode: null,
    availableModes: ['home', 'away', 'night', 'vacation', 'custom_bypass'].slice(0, modes),
    codeRequired: false,
    lastChangedAt: NOW,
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

export const CARD_HANDLERS = {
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
