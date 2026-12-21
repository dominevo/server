import { DeviceFeature, DeviceRole, DeviceType } from '../../device-type.js'
import { buildHeroModel } from '../../hero/build-hero-model.js'
import type { Draft } from '../../hero/hero-draft.js'
import type { HeroModel } from '../../hero/hero-model.js'

export const NOW = 1_700_000_000_000

export interface TileFixture {
  readonly label: string
  readonly type: string
  readonly role: string | null
  readonly caps: readonly string[]
  readonly features: readonly string[]
  readonly slices: Record<string, unknown>
  readonly online?: boolean
  readonly canActuate?: boolean
}

const fx = (
  label: string,
  type: string,
  caps: readonly string[],
  slices: Record<string, unknown>,
  o: Partial<TileFixture> = {},
): TileFixture => ({
  label,
  type,
  role: null,
  caps,
  features: [],
  slices,
  ...o,
})

const cover = (state: string, position: number) => ({
  cover: { state, position, tiltPosition: null, lastChangedAt: 0 },
})
const alarm = (state: string, extra: object = {}) => ({
  'alarm-panel': {
    state,
    availableModes: ['home', 'away', 'night'],
    codeRequired: false,
    lastChangedAt: NOW,
    ...extra,
  },
})
const lock = (state: string) => ({
  'lock-control': { state, lastChangedAt: NOW },
})

const appliance = (state: string, extra: object = {}) => ({
  dishwasher: {
    availability: 'available',
    state,
    operationState: null,
    program: null,
    selectedProgram: null,
    availablePrograms: [],
    remaining: null,
    delayedStart: null,
    progress: null,
    doorOpen: null,
    doorLocked: null,
    remoteStartAllowed: null,
    remoteControlActive: null,
    localControlActive: null,
    powerOn: null,
    powerState: null,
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
    ...extra,
  },
})
const presence = (state: string) => ({
  presence: { state, location: null, gps: null, lastChangedAt: NOW },
})

export const TILE_FIXTURES: readonly TileFixture[] = [
  fx('light on', DeviceType.Light, ['switch', 'brightness'], {
    switch: { on: true, lastChangedAt: 1 },
    brightness: { level: 40, lastChangedAt: 1 },
  }),
  fx('switch off', DeviceType.Switch, ['switch'], {
    switch: { on: false, lastChangedAt: 1 },
  }),
  fx('siren sounding', DeviceType.Siren, ['switch'], {
    switch: { on: true, lastChangedAt: 1 },
  }),
  fx('lock locked', DeviceType.Lock, ['lock-control'], lock('locked')),
  fx('lock jammed', DeviceType.Lock, ['lock-control'], lock('jammed')),
  fx('lock locked, read-only', DeviceType.Lock, ['lock-control'], lock('locked'), {
    canActuate: false,
  }),
  fx('cover garage closed', DeviceType.Cover, ['cover'], cover('closed', 0), {
    role: DeviceRole.CoverGarage,
    features: [DeviceFeature.CoverPositionable, DeviceFeature.CoverStoppable],
  }),
  fx('cover shutter partial', DeviceType.Cover, ['cover'], cover('open', 60), {
    role: DeviceRole.CoverShutter,
    features: [DeviceFeature.CoverPositionable, DeviceFeature.CoverStoppable],
  }),
  fx('cover window opening', DeviceType.Cover, ['cover'], cover('opening', 30), {
    role: DeviceRole.CoverWindow,
  }),
  fx('alarm disarmed', DeviceType.AlarmPanel, ['alarm-panel'], alarm('disarmed')),
  fx(
    'alarm armed away, code required',
    DeviceType.AlarmPanel,
    ['alarm-panel'],
    alarm('armed_away', { codeRequired: true }),
  ),
  fx('script ready', DeviceType.Script, ['script-runner'], {
    'script-runner': { isRunning: false, lastRunAt: 1, lastRunSuccess: true },
  }),
  fx('button', DeviceType.Button, ['button'], {}),
  fx('lock offline', DeviceType.Lock, ['lock-control'], lock('locked'), {
    online: false,
  }),
  // One tile per device type that had none (planning#1417).
  fx('humidifier humidifying', DeviceType.Humidifier, ['humidifier'], {
    humidifier: {
      on: true,
      currentHumidity: 40,
      targetHumidity: 50,
      mode: null,
      availableModes: [],
      action: 'humidifying',
      minHumidity: 30,
      maxHumidity: 80,
      lastChangedAt: NOW,
    },
  }),
  fx('washer running', DeviceType.Washer, ['dishwasher'], appliance('running')),
  fx('dryer paused', DeviceType.Dryer, ['dishwasher'], appliance('paused')),
  fx('dishwasher finished', DeviceType.Dishwasher, ['dishwasher'], appliance('finished')),
  fx('dishwasher error', DeviceType.Dishwasher, ['dishwasher'], appliance('error')),
  fx('person home', DeviceType.Presence, ['presence'], presence('home')),
  fx('phone away', DeviceType.PersonalDevice, ['presence'], presence('not_home')),
  fx('group on', DeviceType.Container, ['group-active'], {
    'group-active': { active: true, lastChangedAt: NOW },
  }),
  fx('update available', DeviceType.Update, ['update'], {
    update: {
      currentVersion: '1.0',
      availableVersion: '1.1',
      updatable: true,
      updateAvailable: true,
      state: null,
      inProgress: false,
    },
  }),
  fx('event emitter listening', DeviceType.EventEmitter, ['event-emitter'], {
    'event-emitter': { eventTypes: [], vocabulary: [], lastEvent: null, eventCountSinceStart: 0 },
  }),
  fx('image shown', DeviceType.Image, ['image'], {
    image: { url: 'https://example.com/a.jpg', lastUpdated: NOW },
  }),
  fx(
    'air quality poor',
    DeviceType.Sensor,
    ['air-quality-sensor'],
    {
      'air-quality-sensor': { aqi: 120, lastFetchedAt: NOW },
    },
    { role: DeviceRole.AirQualitySensor },
  ),
  fx(
    'control number',
    DeviceType.Control,
    ['control'],
    {
      control: { kind: 'numeric', value: 21, options: [], lastChangedAt: NOW },
    },
    { role: DeviceRole.NumericControl },
  ),
  fx('vehicle', DeviceType.Vehicle, [], {}),
  fx('energy system', DeviceType.EnergySystem, [], {}),
  fx('weather station', DeviceType.WeatherStation, [], {}),
  fx('gateway', DeviceType.Gateway, [], {}),
  fx('notifier', DeviceType.Notifier, [], {}),
  fx('humidity sensor, no reading', DeviceType.Sensor, [], {}, { role: DeviceRole.HumiditySensor }),
]

export function buildFixture(f: TileFixture): Draft<HeroModel> {
  return buildHeroModel({
    device: {
      id: 7,
      type: f.type,
      role: f.role,
      name: 'Dev',
      online: f.online ?? true,
    },
    caps: f.caps,
    features: f.features,
    slices: f.slices,
    now: NOW,
    remoteCommands: null,
    access: { canActuate: f.canActuate ?? true },
  })
}
