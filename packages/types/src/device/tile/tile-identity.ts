/**
 * Which tile a device is, and which state of that tile it is in (planning#1282).
 *
 * Two pure functions, shared by the hero builder (which adopts the tile's tone
 * and animation when its model names a tile state) and by `projectDeviceTile`:
 * a tone must never be read from one rule here and another there.
 */
import { DeviceRole, DeviceType } from '../device-type.js'
import type { HeroState } from '../hero/hero-state.js'
import { TILE_ROLE_STATES, type TileHeatActivity, type TileKind } from './tile-vocabulary.js'

/** The kind and role of a tile; the role is a key of `TILE_ROLE_STATES[kind]`. */
export interface TileIdentity {
  readonly kind: TileKind
  readonly role: string
}

const LIGHT_ROLES: ReadonlySet<string> = new Set([
  DeviceRole.Floodlight,
  DeviceRole.Spotlight,
  DeviceRole.SwitchLight,
])
const HEATER_ROLES: ReadonlySet<string> = new Set([DeviceRole.SwitchHeater])

const COVER_ROLES: Readonly<Record<string, string>> = {
  [DeviceRole.CoverBlind]: 'blind',
  [DeviceRole.CoverShutter]: 'shutter',
  [DeviceRole.CoverAwning]: 'awning',
  [DeviceRole.CoverCurtain]: 'curtain',
  [DeviceRole.CoverGarage]: 'garage',
  [DeviceRole.CoverGate]: 'gate',
  [DeviceRole.CoverDoor]: 'door',
  [DeviceRole.CoverWindow]: 'window',
}

const CONTROL_ROLES: Readonly<Record<string, string>> = {
  [DeviceRole.NumericControl]: 'number',
  [DeviceRole.SelectControl]: 'select',
  [DeviceRole.TextControl]: 'text',
  [DeviceRole.DateTimeControl]: 'date-time',
}

/**
 * Every role a `DeviceType.Sensor` can have: the `*-sensor` roles and the ambient monitor. Derived from
 * {@link DeviceRole}, so a new sensor role is a missing key of {@link SENSOR_IDENTITY} (a build error)
 * until it is given a tile role.
 */
// A sensor role not named `*-sensor` must be added to this union by hand; otherwise it falls back to SENSOR_DEFAULT.
export type SensorRole = Extract<DeviceRole, `${string}-sensor`> | DeviceRole.AmbientMonitor

const binary = (role: string): TileIdentity => ({ kind: 'sensor-binary', role })
const measured = (role: string): TileIdentity => ({ kind: 'sensor-measurement', role })

/** The tile of every sensor role. Exhaustive over {@link SensorRole}; none is `generic`. */
export const SENSOR_IDENTITY = {
  [DeviceRole.LeakSensor]: binary('leak'),
  [DeviceRole.SmokeSensor]: binary('smoke'),
  [DeviceRole.COSensor]: binary('smoke'),
  [DeviceRole.GasSensor]: binary('smoke'),
  [DeviceRole.ContactSensor]: binary('contact'),
  // Motion and presence / occupancy (mmWave, PIR) are ONE tile: Occupied / Clear.
  [DeviceRole.MotionSensor]: binary('motion'),
  [DeviceRole.PirSensor]: binary('motion'),
  [DeviceRole.TamperSensor]: binary('tamper'),
  [DeviceRole.VibrationSensor]: binary('vibration'),
  [DeviceRole.ConnectivitySensor]: binary('connectivity'),
  [DeviceRole.SoundSensor]: binary('sound'),
  [DeviceRole.BinarySensor]: binary('binary'),
  [DeviceRole.TemperatureSensor]: measured('temperature'),
  [DeviceRole.AmbientMonitor]: measured('ambient'),
  [DeviceRole.HumiditySensor]: measured('humidity'),
  [DeviceRole.AmbientLightSensor]: measured('illuminance'),
  [DeviceRole.PressureSensor]: measured('pressure'),
  [DeviceRole.WindSensor]: measured('wind'),
  [DeviceRole.RainSensor]: measured('rain'),
  [DeviceRole.UvSensor]: measured('uv'),
  [DeviceRole.SolarRadiationSensor]: measured('solar-radiation'),
  [DeviceRole.SoilMoistureSensor]: measured('soil-moisture'),
  [DeviceRole.PowerSensor]: measured('power'),
  [DeviceRole.EnergySensor]: measured('energy'),
  [DeviceRole.VoltageSensor]: measured('voltage'),
  [DeviceRole.CurrentSensor]: measured('current'),
  [DeviceRole.AirQualitySensor]: measured('air-quality'),
  [DeviceRole.BatterySensor]: measured('battery'),
  [DeviceRole.NumericSensor]: measured('numeric'),
  [DeviceRole.GenericSensor]: measured('numeric'),
  [DeviceRole.EnumSensor]: measured('enum'),
  [DeviceRole.DateTimeSensor]: measured('timestamp'),
} as const satisfies Readonly<Record<SensorRole, TileIdentity>>

function isSensorRole(role: string): role is SensorRole {
  return Object.keys(SENSOR_IDENTITY).includes(role)
}

/** A sensor with no role, or a role the sensors do not name, still measures: a plain reading. */
const SENSOR_DEFAULT: TileIdentity = measured('numeric')

const GENERIC: TileIdentity = { kind: 'generic', role: 'generic' }

const of = (kind: TileKind, role: string): TileIdentity => ({ kind, role })

/**
 * What each device type is drawn as, given its role. EXHAUSTIVE over {@link DeviceType}: adding a type
 * is a compile error here until it has a tile (operator 2026-12-20, planning#1417). `Generic` is the
 * only type that stays `generic`.
 */
const TYPE_IDENTITY = {
  [DeviceType.Camera]: () => of('camera', 'camera'),
  [DeviceType.Siren]: () => of('siren', 'siren'),
  [DeviceType.Light]: () => of('light', 'light'),
  [DeviceType.Fan]: () => of('fan', 'fan'),
  [DeviceType.Switch]: () => of('switch', 'plug'),
  [DeviceType.Lock]: () => of('lock', 'lock'),
  [DeviceType.Cover]: (r) => of('cover', COVER_ROLES[r] ?? 'shutter'),
  [DeviceType.Valve]: () => of('valve', 'valve'),
  [DeviceType.Climate]: () => of('climate', 'climate'),
  [DeviceType.AlarmPanel]: () => of('alarm', 'alarm'),
  [DeviceType.Button]: () => of('action', 'button'),
  [DeviceType.Script]: () => of('action', 'script'),
  [DeviceType.Automation]: () => of('action', 'script'),
  [DeviceType.Vacuum]: () => of('vacuum', 'vacuum'),
  [DeviceType.LawnMower]: () => of('mower', 'mower'),
  [DeviceType.MediaPlayer]: () => of('media', 'media'),
  [DeviceType.Sensor]: (r) => (isSensorRole(r) ? SENSOR_IDENTITY[r] : SENSOR_DEFAULT),
  [DeviceType.Humidifier]: () => of('humidifier', 'humidifier'),
  [DeviceType.WaterHeater]: () => of('water-heater', 'water-heater'),
  [DeviceType.Washer]: () => of('appliance', 'washer'),
  [DeviceType.Dryer]: () => of('appliance', 'dryer'),
  [DeviceType.Dishwasher]: () => of('appliance', 'dishwasher'),
  [DeviceType.PetFeeder]: () => of('pet-feeder', 'feeder'),
  [DeviceType.PetFountain]: () => of('pet-fountain', 'fountain'),
  [DeviceType.Vehicle]: () => of('vehicle', 'vehicle'),
  [DeviceType.EnergySystem]: () => of('energy', 'system'),
  [DeviceType.Weather]: () => of('weather', 'forecast'),
  [DeviceType.WeatherStation]: () => of('weather', 'station'),
  [DeviceType.Presence]: () => of('presence', 'person'),
  [DeviceType.PersonalDevice]: () => of('presence', 'phone'),
  [DeviceType.Container]: () => of('group', 'group'),
  [DeviceType.HeatPump]: () => of('heat-pump', 'heat-pump'),
  [DeviceType.Gateway]: () => of('gateway', 'gateway'),
  [DeviceType.Workload]: () => of('workload', 'workload'),
  [DeviceType.Update]: () => of('update', 'update'),
  [DeviceType.Notifier]: () => of('notifier', 'notifier'),
  [DeviceType.EventEmitter]: () => of('event-emitter', 'event-emitter'),
  [DeviceType.Image]: () => of('image', 'image'),
  [DeviceType.Control]: (r) => of('control', CONTROL_ROLES[r] ?? 'number'),
  [DeviceType.Generic]: () => GENERIC,
} as const satisfies Readonly<Record<DeviceType, (role: string) => TileIdentity>>

function isDeviceType(type: string): type is DeviceType {
  return Object.keys(TYPE_IDENTITY).includes(type)
}

/**
 * The tile a device of `type` and `role` is drawn as. A role can move a device off its type's tile (a
 * switch that is a light, a fan, a siren, a heater); a type this build has never heard of is `generic`.
 */
export function tileIdentityOf(type: string, role: string | null): TileIdentity {
  const r = role ?? ''
  if (type === DeviceType.Camera) return TYPE_IDENTITY[DeviceType.Camera]()
  if (type === DeviceType.Siren || r === DeviceRole.Siren) return TYPE_IDENTITY[DeviceType.Siren]()
  if (type === DeviceType.Light || LIGHT_ROLES.has(r)) return TYPE_IDENTITY[DeviceType.Light]()
  if (type === DeviceType.Fan || r === DeviceRole.SwitchFan) return TYPE_IDENTITY[DeviceType.Fan]()
  if (HEATER_ROLES.has(r)) return of('heater', 'heater')
  return isDeviceType(type) ? TYPE_IDENTITY[type](r) : GENERIC
}

/** What a contribution says about the tile state, ahead of the hero's coarser eight states. */
export interface TileStateReading {
  readonly kind: TileKind
  readonly state: string
  /** What a device that is on is doing, where its state word does not say it (`tileToneOf`). */
  readonly activity?: TileHeatActivity
}

/** The tile state a hero state reads as; a hero state absent from the map says nothing for this kind. */
type StateMap = Readonly<Partial<Record<HeroState, string>>>

const POWER_STATES: StateMap = {
  on: 'on',
  running: 'on',
  alert: 'on',
  off: 'off',
  idle: 'off',
  standby: 'off',
}
const ONLINE_STATES: StateMap = {
  on: 'online',
  off: 'online',
  running: 'online',
  idle: 'online',
  standby: 'online',
  alert: 'online',
  // An online device with no reading of its own is still online: its connection is what the tile says.
  unknown: 'online',
}
const CYCLE_STATES: StateMap = {
  running: 'running',
  alert: 'error',
  idle: 'idle',
  standby: 'idle',
  off: 'idle',
  on: 'idle',
}
const PRESENCE_STATES: StateMap = {
  on: 'home',
  running: 'home',
  off: 'away',
  idle: 'away',
  standby: 'away',
}
const HEATING_STATES: StateMap = {
  idle: 'idle',
  on: 'heating',
  running: 'heating',
  alert: 'heating',
  off: 'off',
  standby: 'off',
}
const READING_STATES: StateMap = {
  on: 'normal',
  off: 'normal',
  running: 'normal',
  idle: 'normal',
  standby: 'normal',
  alert: 'normal',
}
const READY_STATES: StateMap = {
  on: 'ready',
  off: 'ready',
  running: 'ready',
  idle: 'ready',
  standby: 'ready',
  alert: 'ready',
  unknown: 'ready',
}

/**
 * Per kind, how the hero's eight states read when the kind has no contribution of its own. EXHAUSTIVE
 * over {@link TileKind}: a new kind is a build error here until it says how it is read. An empty map =
 * this kind needs a contribution (`tileState`) to say anything.
 */
const FALLBACK: Readonly<Record<TileKind, (role: string) => StateMap>> = {
  light: () => POWER_STATES,
  switch: () => POWER_STATES,
  fan: () => POWER_STATES,
  generic: () => POWER_STATES,
  group: () => POWER_STATES,
  heater: () => HEATING_STATES,
  'water-heater': () => HEATING_STATES,
  humidifier: () => ({
    on: 'on',
    running: 'active',
    alert: 'on',
    idle: 'idle',
    off: 'off',
    standby: 'off',
  }),
  siren: () => ({
    on: 'sounding',
    running: 'sounding',
    alert: 'sounding',
    off: 'silent',
    idle: 'silent',
    standby: 'silent',
  }),
  camera: () => ({
    on: 'idle',
    off: 'idle',
    running: 'idle',
    idle: 'idle',
    standby: 'idle',
    alert: 'idle',
    unknown: 'idle',
  }),
  'sensor-binary': binaryStates,
  'sensor-measurement': (role) => (role === 'air-quality' ? {} : READING_STATES),
  appliance: () => CYCLE_STATES,
  'pet-feeder': () => ({
    running: 'feeding',
    alert: 'error',
    standby: 'low',
    idle: 'ready',
    on: 'ready',
    off: 'ready',
  }),
  'pet-fountain': () => ({
    running: 'running',
    on: 'running',
    alert: 'error',
    off: 'off',
    idle: 'off',
    standby: 'off',
  }),
  vehicle: () => ONLINE_STATES,
  energy: () => ONLINE_STATES,
  weather: () => ONLINE_STATES,
  gateway: () => ONLINE_STATES,
  presence: () => PRESENCE_STATES,
  'heat-pump': () => ({
    on: 'running',
    running: 'running',
    idle: 'idle',
    off: 'idle',
    standby: 'idle',
  }),
  workload: () => ({
    on: 'running',
    running: 'changing',
    alert: 'crashed',
    off: 'stopped',
    standby: 'paused',
  }),
  update: () => ({
    running: 'installing',
    standby: 'available',
    idle: 'current',
    on: 'current',
    off: 'current',
  }),
  notifier: () => READY_STATES,
  'event-emitter': () => ({
    idle: 'listening',
    on: 'listening',
    off: 'listening',
    running: 'listening',
    standby: 'listening',
  }),
  image: () => ({ on: 'ready', idle: 'empty' }),
  control: () => ({ on: 'ready', off: 'ready', running: 'ready', idle: 'ready', standby: 'ready' }),
  // Kinds whose states the hero's eight cannot tell: a contribution names them (`tileState`).
  lock: () => ({}),
  cover: () => ({}),
  valve: () => ({}),
  climate: () => ({}),
  alarm: () => ({}),
  action: () => ({}),
  vacuum: () => ({}),
  mower: () => ({}),
  media: () => ({}),
}

/** The state of a kind the hero's eight states are enough to tell; `null` = this kind needs a contribution. */
function fallbackState(identity: TileIdentity, hero: HeroState): string | null {
  return FALLBACK[identity.kind](identity.role)[hero] ?? null
}

/** A binary sensor reads its role's two words: the hit word when the hero is on, running or alert. */
function binaryStates(role: string): StateMap {
  const [clear, hit] = BINARY_WORDS[role] ?? ['inactive', 'active']
  // A contact that is merely `running` is not open: only `on` and `alert` say so.
  const running = role === 'contact' ? clear : hit
  return { on: hit, running, alert: hit, off: clear, idle: clear, standby: clear }
}

/** Per binary role: the quiet word, then the hit word. A contact is open on `on` or `alert` only. */
const BINARY_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  leak: ['dry', 'wet'],
  smoke: ['clear', 'smoke'],
  contact: ['closed', 'open'],
  motion: ['clear', 'motion'],
  tamper: ['clear', 'tampered'],
  vibration: ['still', 'vibration'],
  connectivity: ['disconnected', 'connected'],
  sound: ['quiet', 'sound'],
  binary: ['inactive', 'active'],
}

/** The role's own states, or `null` when `state` is not one of them. */
function allowed(identity: TileIdentity, state: string): boolean {
  const roles: Readonly<Record<string, readonly string[]>> = TILE_ROLE_STATES[identity.kind]
  return roles[identity.role]?.includes(state) === true
}

/**
 * The state of the tile. Offline and unknown come first and are never overruled
 * (D315/D393); a contribution's own reading wins over the hero fallback; a state
 * the role does not have (a window is never `partial`) is read as the nearest it
 * has, and a kind with no reading at all is `unknown`, never a guess.
 */
export function tileStateOf(
  identity: TileIdentity,
  hero: HeroState,
  reading: TileStateReading | undefined,
): string {
  if (hero === 'offline') return 'offline'
  const own = reading !== undefined && reading.kind === identity.kind ? reading.state : null
  if (own !== null) {
    if (allowed(identity, own)) return own
    if (own === 'partial' && allowed(identity, 'open')) return 'open'
  }
  // A reading this role does not have (a temperature on a humidity sensor) is no reading of its own.
  const state = fallbackState(identity, hero)
  return state !== null && allowed(identity, state) ? state : 'unknown'
}
