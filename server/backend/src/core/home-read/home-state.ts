/** What kind of thing a device is to a person, and the one state they would read on it. Pure. */
import {
  AlarmPanelStatusSchema,
  BinaryStatusSchema,
  BrightnessStatusSchema,
  ClimateControlStatusSchema,
  ContactStatusSchema,
  CoverStatusSchema,
  DeviceType,
  FloodStatusSchema,
  GasStatusSchema,
  type HomeKind,
  type HomeReading,
  type HomeState,
  HumidifierStatusSchema,
  HumiditySensorStatusSchema,
  LawnMowerControlStatusSchema,
  LockControlStatusSchema,
  MediaPlayerStatusSchema,
  MotionStatusSchema,
  RunningStateStatusSchema,
  SirenStatusSchema,
  SmokeStatusSchema,
  SwitchStatusSchema,
  TemperatureSensorStatusSchema,
  VacuumControlStatusSchema,
  ValveStatusSchema,
} from '@dominevo/types'
import type { z } from 'zod'
import type { DeviceRead } from './home-statuses.js'

const KIND_OF_TYPE: Readonly<Partial<Record<DeviceType, HomeKind>>> = {
  [DeviceType.Camera]: 'camera',
  [DeviceType.Light]: 'light',
  [DeviceType.Switch]: 'switch',
  [DeviceType.Siren]: 'alarm',
  [DeviceType.AlarmPanel]: 'alarm',
  [DeviceType.Sensor]: 'sensor',
  [DeviceType.Climate]: 'climate',
  [DeviceType.WaterHeater]: 'climate',
  [DeviceType.Humidifier]: 'climate',
  [DeviceType.HeatPump]: 'climate',
  [DeviceType.Lock]: 'lock',
  [DeviceType.Cover]: 'cover',
  [DeviceType.Valve]: 'cover',
  [DeviceType.Fan]: 'fan',
  [DeviceType.MediaPlayer]: 'media',
  [DeviceType.Vacuum]: 'appliance',
  [DeviceType.LawnMower]: 'appliance',
  [DeviceType.Dishwasher]: 'appliance',
  [DeviceType.Washer]: 'appliance',
  [DeviceType.Dryer]: 'appliance',
  [DeviceType.PetFeeder]: 'appliance',
  [DeviceType.PetFountain]: 'appliance',
}

/**
 * The capabilities whose status says a state, and the fields read. Only those are judged: a status
 * that lacks another field still says what it says.
 */
const READS = {
  contact: ContactStatusSchema.pick({ entryOpen: true }),
  'lock-control': LockControlStatusSchema.pick({ state: true }),
  cover: CoverStatusSchema.pick({ state: true, position: true }),
  valve: ValveStatusSchema.pick({ state: true, position: true }),
  'alarm-panel': AlarmPanelStatusSchema.pick({ state: true }),
  siren: SirenStatusSchema.pick({ active: true }),
  'media-player': MediaPlayerStatusSchema.pick({ state: true }),
  'vacuum-control': VacuumControlStatusSchema.pick({ state: true }),
  'lawn-mower-control': LawnMowerControlStatusSchema.pick({ activity: true }),
  'climate-control': ClimateControlStatusSchema.pick({ mode: true, currentTemp: true }),
  humidifier: HumidifierStatusSchema.pick({ on: true, currentHumidity: true }),
  'running-state': RunningStateStatusSchema.pick({ running: true }),
  switch: SwitchStatusSchema.pick({ on: true }),
  brightness: BrightnessStatusSchema.pick({ level: true }),
  smoke: SmokeStatusSchema.pick({ detected: true }),
  gas: GasStatusSchema.pick({ detected: true }),
  flood: FloodStatusSchema.pick({ flooded: true }),
  motion: MotionStatusSchema.pick({ detected: true }),
  binary: BinaryStatusSchema.pick({ on: true }),
  'temperature-sensor': TemperatureSensorStatusSchema.pick({ temperature: true }),
  'humidity-sensor': HumiditySensorStatusSchema.pick({ humidity: true }),
} as const
type StateCap = keyof typeof READS

/** What a thing of each kind says its state with: nothing else is asked of it. */
const CAPS_OF_KIND: Readonly<Partial<Record<HomeKind, readonly StateCap[]>>> = {
  // A camera that answers is on; what it senses is an event.
  camera: [],
  light: ['switch', 'brightness'],
  switch: ['switch', 'running-state'],
  door_or_window: ['contact'],
  lock: ['lock-control', 'contact'],
  cover: ['cover', 'valve'],
  climate: ['climate-control', 'humidifier', 'running-state', 'switch'],
  fan: ['running-state', 'switch'],
  media: ['media-player', 'switch'],
  appliance: ['vacuum-control', 'lawn-mower-control', 'running-state', 'switch'],
  alarm: ['alarm-panel', 'siren', 'switch'],
  sensor: ['smoke', 'gas', 'flood', 'motion', 'temperature-sensor', 'humidity-sensor', 'binary'],
}
export const stateCapsOf = (kind: HomeKind): readonly string[] =>
  CAPS_OF_KIND[kind] ?? Object.keys(READS)

/** What a person would not call on or open: they report a state all the time. */
const NEVER_ACTIVE: ReadonlySet<HomeKind> = new Set(['camera', 'sensor', 'other'])
/** Whether a thing of this kind is asked when the question is what is on, open or running. */
export const canBeActive = (kind: HomeKind): boolean => !NEVER_ACTIVE.has(kind)
type CapStatuses = Readonly<Record<string, unknown>>

export interface ReadState {
  readonly state: HomeState | null
  readonly reading: HomeReading | null
}

/** The kind a device's type says; a sensor that has a contact is a door or a window. */
export function kindOf(type: DeviceType, hasContact: boolean): HomeKind {
  const kind = KIND_OF_TYPE[type] ?? 'other'
  return kind === 'sensor' && hasContact ? 'door_or_window' : kind
}

function statusIn<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> | null {
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const percent = (value: number | null | undefined): HomeReading | null =>
  value === null || value === undefined ? null : { value: Math.round(value), unit: '%' }
const celsius = (value: number | null | undefined): HomeReading | null =>
  value === null || value === undefined ? null : { value: Math.round(value * 10) / 10, unit: '°C' }
const onOff = (on: boolean): HomeState => (on ? 'on' : 'off')
const detected = (yes: boolean): HomeState => (yes ? 'detected' : 'clear')

/** A cover or a valve: `stopped` says nothing by itself, where it stopped does. */
function openingOf(status: { state: string; position: number | null }): ReadState | null {
  const { state, position } = status
  if (state === 'stopped') {
    if (position === null) return null
    if (position <= 0) return { state: 'closed', reading: null }
    if (position >= 100) return { state: 'open', reading: null }
  }
  const reading = percent(position)
  if (state === 'opening' || state === 'closing') return { state, reading }
  if (state === 'closed') return { state, reading: null }
  if (state === 'open' && (position === null || position >= 100)) return { state, reading: null }
  return { state: 'part_open', reading }
}

function mediaStateOf(state: string): HomeState {
  switch (state) {
    case 'playing':
    case 'buffering':
      return 'playing'
    case 'paused':
      return 'paused'
    case 'off':
    case 'standby':
      return 'off'
    default:
      return 'idle'
  }
}

function robotStateOf(state: string): HomeState {
  switch (state) {
    case 'cleaning':
    case 'mowing':
    case 'returning':
    case 'drying':
      return 'running'
    case 'paused':
    case 'docked':
    case 'error':
      return state
    default:
      return 'idle'
  }
}

function alarmStateOf(state: string): HomeState {
  if (state === 'disarmed' || state === 'triggered') return state
  return state === 'disarming' ? 'disarmed' : 'armed'
}

/**
 * One capability after the other, the most telling first; `null` = none of them reports a state. A
 * lock or a contact that did not answer is not covered up by what the rest of the device says.
 */
function reportedStateOf(statuses: CapStatuses, asked: readonly string[]): ReadState | null {
  const contact = statusIn(READS.contact, statuses['contact'])
  if (contact?.entryOpen === true) return { state: 'open', reading: null }
  const lock = statusIn(READS['lock-control'], statuses['lock-control'])
  if (lock) return { state: lock.state === 'door-open' ? 'open' : lock.state, reading: null }
  if (asked.includes('lock-control')) return null
  if (contact) return { state: 'closed', reading: null }
  if (asked.includes('contact')) return null
  const opening =
    statusIn(READS.cover, statuses['cover']) ?? statusIn(READS.valve, statuses['valve'])
  if (opening) return openingOf(opening)
  const alarm = statusIn(READS['alarm-panel'], statuses['alarm-panel'])
  if (alarm) return { state: alarmStateOf(alarm.state), reading: null }
  const siren = statusIn(READS.siren, statuses['siren'])
  if (siren) return { state: onOff(siren.active), reading: null }
  const media = statusIn(READS['media-player'], statuses['media-player'])
  if (media) return { state: mediaStateOf(media.state), reading: null }
  const vacuum = statusIn(READS['vacuum-control'], statuses['vacuum-control'])
  if (vacuum) return { state: robotStateOf(vacuum.state), reading: null }
  const mower = statusIn(READS['lawn-mower-control'], statuses['lawn-mower-control'])
  if (mower) return { state: robotStateOf(mower.activity), reading: null }
  const climate = statusIn(READS['climate-control'], statuses['climate-control'])
  if (climate)
    return { state: onOff(climate.mode !== 'off'), reading: celsius(climate.currentTemp) }
  const humidifier = statusIn(READS.humidifier, statuses['humidifier'])
  if (humidifier) {
    return { state: onOff(humidifier.on), reading: percent(humidifier.currentHumidity) }
  }
  const running = statusIn(READS['running-state'], statuses['running-state'])
  if (running && running.running !== null) {
    return { state: running.running ? 'running' : 'idle', reading: null }
  }
  const power = statusIn(READS.switch, statuses['switch'])
  if (power && power.on !== null) {
    const level = power.on ? statusIn(READS.brightness, statuses['brightness']) : null
    return { state: onOff(power.on), reading: percent(level?.level) }
  }
  return sensedStateOf(statuses)
}

function sensedStateOf(statuses: CapStatuses): ReadState | null {
  const danger =
    statusIn(READS.smoke, statuses['smoke'])?.detected ??
    statusIn(READS.gas, statuses['gas'])?.detected ??
    statusIn(READS.flood, statuses['flood'])?.flooded ??
    statusIn(READS.motion, statuses['motion'])?.detected
  if (danger !== undefined) return { state: detected(danger), reading: null }
  const temperature = statusIn(READS['temperature-sensor'], statuses['temperature-sensor'])
  const humidity = statusIn(READS['humidity-sensor'], statuses['humidity-sensor'])
  const reading = celsius(temperature?.temperature) ?? percent(humidity?.humidity)
  if (reading !== null) return { state: null, reading }
  const binary = statusIn(READS.binary, statuses['binary'])
  return binary ? { state: onOff(binary.on), reading: null } : null
}

/** What a person reads on the device. An offline one is `offline`, whatever it last reported. */
export function stateOf({ device, caps, statuses }: DeviceRead): ReadState {
  if (!device.online) return { state: 'offline', reading: null }
  // A camera that answers is on; what it senses is an event, not a state of the camera.
  if (device.type === DeviceType.Camera) return { state: 'on', reading: null }
  return reportedStateOf(statuses, caps) ?? { state: 'unknown', reading: null }
}

const ACTIVE: ReadonlySet<HomeState> = new Set([
  'on',
  'open',
  'opening',
  'closing',
  'part_open',
  'unlocked',
  'unlocking',
  'jammed',
  'playing',
  'running',
  'triggered',
])

/** On, open, unlocked, playing or running: what somebody leaving the house would want to know. */
export function isActive(state: HomeState | null): boolean {
  return state !== null && ACTIVE.has(state)
}
