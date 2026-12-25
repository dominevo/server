/**
 * The vocabulary of a device TILE (planning#1282): the closed lists a tile is
 * made of, shared by the hub and by every client (the phone, the watch, the
 * widgets). Pure data — no I/O.
 *
 * A tile is one device (or one linked action) reduced to what a small surface can
 * draw: a glyph, a tone, a state, at most one primary action and two secondary
 * controls. Which kind a device is, and which states a kind has, are closed lists
 * so a client types its renderer over them and a state without a look is a build
 * error in `tile-look.ts`.
 */
import { z } from 'zod'

export const TILE_KINDS = [
  'light',
  'switch',
  'fan',
  'heater',
  'siren',
  'lock',
  'cover',
  'valve',
  'climate',
  'alarm',
  'action',
  'vacuum',
  'mower',
  'media',
  'sensor-binary',
  'sensor-measurement',
  'camera',
  'humidifier',
  'water-heater',
  'appliance',
  'pet-feeder',
  'pet-fountain',
  'vehicle',
  'energy',
  'weather',
  'presence',
  'group',
  'heat-pump',
  'gateway',
  'workload',
  'update',
  'notifier',
  'event-emitter',
  'image',
  'control',
  'generic',
] as const
export type TileKind = (typeof TILE_KINDS)[number]
export const TileKindSchema: z.ZodType<TileKind> = z.enum(TILE_KINDS)

/** What a device that is on is doing, where its state word does not say it (a water heater, a heat pump). */
export const TileHeatActivitySchema = z.enum(['heat', 'cool', 'idle'])
export type TileHeatActivity = z.infer<typeof TileHeatActivitySchema>

/**
 * The shape a kind's tile takes in a grid by default (planning#1417): `square` is one column, `wide`
 * two. It is the default, never a lock: the operator mixes sizes in a grid by choice. The weather
 * station and the composites (a group, a heat pump, a gateway, an energy system) are wide, they
 * carry more than a square says.
 */
export const TILE_SHAPES = ['square', 'wide'] as const
export type TileShape = (typeof TILE_SHAPES)[number]
export const TileShapeSchema: z.ZodType<TileShape> = z.enum(TILE_SHAPES)

/** The shape of every kind. Exhaustive: a new kind without one does not compile. */
export const TILE_SHAPE_OF_KIND = {
  light: 'square',
  switch: 'square',
  fan: 'square',
  heater: 'square',
  siren: 'square',
  lock: 'square',
  cover: 'square',
  valve: 'square',
  climate: 'square',
  alarm: 'square',
  action: 'square',
  vacuum: 'square',
  mower: 'square',
  media: 'square',
  'sensor-binary': 'square',
  'sensor-measurement': 'square',
  camera: 'square',
  humidifier: 'square',
  'water-heater': 'square',
  appliance: 'square',
  'pet-feeder': 'square',
  'pet-fountain': 'square',
  vehicle: 'square',
  energy: 'wide',
  weather: 'wide',
  presence: 'square',
  group: 'wide',
  'heat-pump': 'wide',
  gateway: 'wide',
  workload: 'square',
  update: 'square',
  notifier: 'square',
  'event-emitter': 'square',
  image: 'square',
  control: 'square',
  generic: 'square',
} as const satisfies Record<TileKind, TileShape>

const POWERED = ['off', 'heating', 'idle', 'unknown', 'offline'] as const
const CYCLE = ['idle', 'running', 'paused', 'done', 'error', 'unknown', 'offline'] as const
const ONLINE = ['online', 'unknown', 'offline'] as const
const PRESENCE = ['home', 'away', 'unknown', 'offline'] as const
const READING = ['normal', 'unknown', 'offline'] as const
const TEMPERATURE = ['normal', 'high', 'critical', 'unknown', 'offline'] as const
const CONTROL = ['ready', 'unknown', 'offline'] as const

/** The roles of every kind and the states each role can be in, `unknown` and `offline` included. */
export const TILE_ROLE_STATES = {
  light: { light: ['on', 'off', 'unknown', 'offline'] },
  switch: { plug: ['on', 'off', 'unknown', 'offline'] },
  fan: { fan: ['on', 'off', 'unknown', 'offline'] },
  heater: { heater: POWERED },
  siren: { siren: ['silent', 'sounding', 'unknown', 'offline'] },
  lock: {
    lock: ['locked', 'unlocked', 'jammed', 'moving', 'unknown', 'offline'],
  },
  cover: {
    shutter: ['open', 'partial', 'closed', 'moving', 'unknown', 'offline'],
    blind: ['open', 'partial', 'closed', 'moving', 'unknown', 'offline'],
    curtain: ['open', 'partial', 'closed', 'moving', 'unknown', 'offline'],
    awning: ['open', 'partial', 'closed', 'moving', 'unknown', 'offline'],
    window: ['open', 'closed', 'moving', 'unknown', 'offline'],
    garage: ['open', 'partial', 'closed', 'moving', 'unknown', 'offline'],
    gate: ['open', 'closed', 'moving', 'unknown', 'offline'],
    door: ['open', 'closed', 'moving', 'unknown', 'offline'],
  },
  valve: { valve: ['closed', 'open', 'moving', 'unknown', 'offline'] },
  climate: { climate: ['off', 'heat', 'cool', 'idle', 'unknown', 'offline'] },
  alarm: {
    alarm: [
      'disarmed',
      'armed_home',
      'armed_away',
      'armed_night',
      'arming',
      'triggered',
      'unknown',
      'offline',
    ],
  },
  action: {
    button: ['ready', 'running', 'failed', 'unknown', 'offline'],
    scene: ['ready', 'running', 'failed', 'unknown', 'offline'],
    script: ['ready', 'running', 'failed', 'unknown', 'offline'],
  },
  vacuum: {
    vacuum: ['docked', 'active', 'paused', 'returning', 'error', 'unknown', 'offline'],
  },
  mower: {
    mower: ['docked', 'active', 'paused', 'returning', 'error', 'unknown', 'offline'],
  },
  media: { media: ['off', 'paused', 'playing', 'unknown', 'offline'] },
  'sensor-binary': {
    leak: ['dry', 'wet', 'unknown', 'offline'],
    smoke: ['clear', 'smoke', 'unknown', 'offline'],
    contact: ['closed', 'open', 'unknown', 'offline'],
    motion: ['clear', 'motion', 'unknown', 'offline'],
    tamper: ['clear', 'tampered', 'unknown', 'offline'],
    vibration: ['still', 'vibration', 'unknown', 'offline'],
    connectivity: ['disconnected', 'connected', 'unknown', 'offline'],
    sound: ['quiet', 'sound', 'unknown', 'offline'],
    binary: ['inactive', 'active', 'unknown', 'offline'],
  },
  'sensor-measurement': {
    temperature: TEMPERATURE,
    ambient: TEMPERATURE,
    humidity: READING,
    pressure: READING,
    illuminance: READING,
    wind: READING,
    rain: READING,
    uv: READING,
    'solar-radiation': READING,
    'soil-moisture': READING,
    power: READING,
    energy: READING,
    voltage: READING,
    current: READING,
    battery: READING,
    numeric: READING,
    enum: READING,
    timestamp: READING,
    'air-quality': ['good', 'moderate', 'poor', 'unhealthy', 'unknown', 'offline'],
  },
  camera: { camera: ['idle', 'recording', 'detection', 'unknown', 'offline'] },
  humidifier: { humidifier: ['off', 'on', 'active', 'idle', 'unknown', 'offline'] },
  'water-heater': { 'water-heater': POWERED },
  appliance: { washer: CYCLE, dryer: CYCLE, dishwasher: CYCLE },
  'pet-feeder': {
    feeder: ['ready', 'feeding', 'low', 'error', 'unknown', 'offline'],
  },
  'pet-fountain': { fountain: ['off', 'running', 'error', 'unknown', 'offline'] },
  vehicle: { vehicle: ONLINE },
  energy: { system: ONLINE },
  weather: { station: ONLINE, forecast: ONLINE },
  presence: { person: PRESENCE, phone: PRESENCE },
  group: { group: ['on', 'off', 'unknown', 'offline'] },
  'heat-pump': { 'heat-pump': ['idle', 'running', 'unknown', 'offline'] },
  gateway: { gateway: ONLINE },
  workload: {
    workload: ['running', 'paused', 'stopped', 'changing', 'crashed', 'unknown', 'offline'],
  },
  update: { update: ['current', 'available', 'installing', 'unknown', 'offline'] },
  notifier: { notifier: ['ready', 'unknown', 'offline'] },
  'event-emitter': { 'event-emitter': ['listening', 'unknown', 'offline'] },
  image: { image: ['ready', 'empty', 'unknown', 'offline'] },
  control: { number: CONTROL, select: CONTROL, text: CONTROL, 'date-time': CONTROL },
  generic: { generic: ['on', 'off', 'unknown', 'offline'] },
} as const satisfies Record<TileKind, Record<string, readonly string[]>>

export type TileRolesOf<K extends TileKind> = keyof (typeof TILE_ROLE_STATES)[K] & string
export type TileRole = { [K in TileKind]: TileRolesOf<K> }[TileKind]
export type TileStatesOf<
  K extends TileKind,
  R extends TileRolesOf<K>,
> = (typeof TILE_ROLE_STATES)[K][R &
  keyof (typeof TILE_ROLE_STATES)[K]] extends readonly (infer S)[]
  ? S & string
  : never
export type TileState = {
  [K in TileKind]: {
    [R in TileRolesOf<K>]: TileStatesOf<K, R>
  }[TileRolesOf<K>]
}[TileKind]

/** Every role of every kind, as one list (a spec holds it to {@link TILE_ROLE_STATES}). */
export const TILE_ROLES = [
  'light',
  'plug',
  'fan',
  'heater',
  'siren',
  'lock',
  'shutter',
  'blind',
  'curtain',
  'awning',
  'window',
  'garage',
  'gate',
  'door',
  'valve',
  'climate',
  'alarm',
  'button',
  'scene',
  'script',
  'vacuum',
  'mower',
  'media',
  'leak',
  'smoke',
  'contact',
  'motion',
  'temperature',
  'camera',
  'generic',
  'tamper',
  'vibration',
  'connectivity',
  'sound',
  'binary',
  'ambient',
  'humidity',
  'pressure',
  'illuminance',
  'wind',
  'rain',
  'uv',
  'solar-radiation',
  'soil-moisture',
  'power',
  'energy',
  'voltage',
  'current',
  'battery',
  'numeric',
  'enum',
  'timestamp',
  'air-quality',
  'humidifier',
  'water-heater',
  'washer',
  'dryer',
  'dishwasher',
  'feeder',
  'fountain',
  'vehicle',
  'system',
  'station',
  'forecast',
  'person',
  'phone',
  'group',
  'heat-pump',
  'gateway',
  'workload',
  'update',
  'notifier',
  'event-emitter',
  'image',
  'number',
  'select',
  'text',
  'date-time',
] as const satisfies readonly TileRole[]
/** Every state of every role, as one list (a spec holds it to {@link TILE_ROLE_STATES}). */
export const TILE_STATES = [
  'on',
  'off',
  'unknown',
  'offline',
  'heating',
  'idle',
  'silent',
  'sounding',
  'locked',
  'unlocked',
  'jammed',
  'moving',
  'open',
  'partial',
  'closed',
  'heat',
  'cool',
  'disarmed',
  'armed_home',
  'armed_away',
  'armed_night',
  'arming',
  'triggered',
  'ready',
  'running',
  'failed',
  'docked',
  'active',
  'paused',
  'returning',
  'error',
  'playing',
  'dry',
  'wet',
  'clear',
  'smoke',
  'motion',
  'normal',
  'high',
  'critical',
  'recording',
  'detection',
  'tampered',
  'still',
  'vibration',
  'disconnected',
  'connected',
  'quiet',
  'sound',
  'inactive',
  'good',
  'moderate',
  'poor',
  'unhealthy',
  'done',
  'feeding',
  'low',
  'online',
  'home',
  'away',
  'stopped',
  'changing',
  'crashed',
  'current',
  'available',
  'installing',
  'listening',
  'empty',
] as const satisfies readonly TileState[]
export const TileRoleSchema: z.ZodType<TileRole> = z.enum(TILE_ROLES)
export const TileStateSchema: z.ZodType<TileState> = z.enum(TILE_STATES)

/** The key a glyph is looked up by: `${kind}.${role}`. A closed list, so a client's glyph table is exhaustive. */
export type TileGlyphKey = {
  [K in TileKind]: `${K}.${TileRolesOf<K>}`
}[TileKind]
export const TILE_GLYPH_KEYS = [
  'light.light',
  'switch.plug',
  'fan.fan',
  'heater.heater',
  'siren.siren',
  'lock.lock',
  'cover.shutter',
  'cover.blind',
  'cover.curtain',
  'cover.awning',
  'cover.window',
  'cover.garage',
  'cover.gate',
  'cover.door',
  'valve.valve',
  'climate.climate',
  'alarm.alarm',
  'action.button',
  'action.scene',
  'action.script',
  'vacuum.vacuum',
  'mower.mower',
  'media.media',
  'sensor-binary.leak',
  'sensor-binary.smoke',
  'sensor-binary.contact',
  'sensor-binary.motion',
  'sensor-measurement.temperature',
  'camera.camera',
  'generic.generic',
  'sensor-binary.tamper',
  'sensor-binary.vibration',
  'sensor-binary.connectivity',
  'sensor-binary.sound',
  'sensor-binary.binary',
  'sensor-measurement.ambient',
  'sensor-measurement.humidity',
  'sensor-measurement.pressure',
  'sensor-measurement.illuminance',
  'sensor-measurement.wind',
  'sensor-measurement.rain',
  'sensor-measurement.uv',
  'sensor-measurement.solar-radiation',
  'sensor-measurement.soil-moisture',
  'sensor-measurement.power',
  'sensor-measurement.energy',
  'sensor-measurement.voltage',
  'sensor-measurement.current',
  'sensor-measurement.battery',
  'sensor-measurement.numeric',
  'sensor-measurement.enum',
  'sensor-measurement.timestamp',
  'sensor-measurement.air-quality',
  'humidifier.humidifier',
  'water-heater.water-heater',
  'appliance.washer',
  'appliance.dryer',
  'appliance.dishwasher',
  'pet-feeder.feeder',
  'pet-fountain.fountain',
  'vehicle.vehicle',
  'energy.system',
  'weather.station',
  'weather.forecast',
  'presence.person',
  'presence.phone',
  'group.group',
  'heat-pump.heat-pump',
  'gateway.gateway',
  'workload.workload',
  'update.update',
  'notifier.notifier',
  'event-emitter.event-emitter',
  'image.image',
  'control.number',
  'control.select',
  'control.text',
  'control.date-time',
] as const satisfies readonly TileGlyphKey[]
export const TileGlyphKeySchema: z.ZodType<TileGlyphKey> = z.enum(TILE_GLYPH_KEYS)

/** What a tap does: the actions a tile's primary button carries. */
export const TILE_ACTION_IDS = [
  'turnOn',
  'turnOff',
  'lock',
  'unlock',
  'retry',
  'open',
  'close',
  'stop',
  'silence',
  'sound',
  'feed',
  'armAway',
  'armHome',
  'armNight',
  'disarm',
  'cancel',
  'run',
  'start',
  'pause',
  'resume',
  'dock',
  'play',
  'snapshot',
] as const
export type TileActionId = (typeof TILE_ACTION_IDS)[number]
export const TileActionIdSchema: z.ZodType<TileActionId> = z.enum(TILE_ACTION_IDS)

/** The actions that carry a value (a slider, a mode): the secondary controls. */
export const TILE_VALUE_ACTION_IDS = [
  'setLevel',
  'setSpeed',
  'setPosition',
  'setSetpoint',
  'setMode',
] as const
export type TileValueActionId = (typeof TILE_VALUE_ACTION_IDS)[number]
export const TileValueActionIdSchema: z.ZodType<TileValueActionId> = z.enum(TILE_VALUE_ACTION_IDS)

/** Which second step an action needs before it runs. */
export const TILE_CONFIRMS = ['unlock', 'disarm', 'garage-open', 'garage-close', 'siren'] as const
export type TileConfirm = (typeof TILE_CONFIRMS)[number]
export const TileConfirmSchema: z.ZodType<TileConfirm> = z.enum(TILE_CONFIRMS)

export const TILE_ANIMATIONS = ['none', 'pulse', 'spin'] as const
export type TileAnimation = (typeof TILE_ANIMATIONS)[number]
export const TileAnimationSchema: z.ZodType<TileAnimation> = z.enum(TILE_ANIMATIONS)

/**
 * The two-state actions: what undoes each one (planning#1414). Only the pairs a person would call
 * "the other direction": a power, a lock and a door or valve. A renderer that wants the reverse of a
 * primary reads it here (or from `TileAction.opposite`), never from a table of its own.
 */
export const TILE_ACTION_OPPOSITE = {
  turnOn: 'turnOff',
  turnOff: 'turnOn',
  lock: 'unlock',
  unlock: 'lock',
  open: 'close',
  close: 'open',
} as const satisfies Readonly<Partial<Record<TileActionId, TileActionId>>>

/** The opposite of `id`, or `undefined` when the action has none. */
export function tileActionOpposite(id: TileActionId): TileActionId | undefined {
  const table: Readonly<Partial<Record<TileActionId, TileActionId>>> = TILE_ACTION_OPPOSITE
  return table[id]
}

/** The actions whose pair is a plain on / off: a tile whose primary is one of these is a toggle. */
export const TILE_TOGGLE_ACTIONS: readonly TileActionId[] = ['turnOn', 'turnOff']

/**
 * The accent role of a kind (planning#1414): the colour family a renderer draws the kind's icon in
 * when it is lit, named by what the kind IS and not by a colour, so each platform keeps its own
 * palette. It does not follow the state, except the lock's secured / exposed pair (see
 * {@link tileAccentOf}); the state's own colour is `tone`.
 */
export const TILE_ACCENTS = [
  'lighting',
  'power',
  'climate',
  'water',
  'access',
  'cover',
  'secured',
  'exposed',
  'safety',
  'media',
  'robot',
  'pet',
  'sensor',
  'system',
  'neutral',
] as const
export type TileAccent = (typeof TILE_ACCENTS)[number]
export const TileAccentSchema: z.ZodType<TileAccent> = z.enum(TILE_ACCENTS)

/** The accent role of every kind. Exhaustive: a new kind without one does not compile. */
export const TILE_KIND_ACCENT = {
  light: 'lighting',
  switch: 'power',
  fan: 'climate',
  heater: 'climate',
  siren: 'safety',
  lock: 'access',
  cover: 'cover',
  valve: 'water',
  climate: 'climate',
  alarm: 'safety',
  action: 'system',
  vacuum: 'robot',
  mower: 'robot',
  media: 'media',
  'sensor-binary': 'sensor',
  'sensor-measurement': 'sensor',
  camera: 'media',
  humidifier: 'climate',
  'water-heater': 'climate',
  appliance: 'power',
  'pet-feeder': 'pet',
  'pet-fountain': 'pet',
  vehicle: 'system',
  energy: 'power',
  weather: 'sensor',
  presence: 'system',
  group: 'system',
  'heat-pump': 'climate',
  gateway: 'system',
  workload: 'system',
  update: 'system',
  notifier: 'system',
  'event-emitter': 'system',
  image: 'media',
  control: 'system',
  generic: 'neutral',
} as const satisfies Record<TileKind, TileAccent>

/**
 * The accent of a tile: the kind's own, except a lock, which is `secured` while it is locked and
 * `exposed` while it is unlocked or jammed (a lock whose state is not known, or that is moving, keeps
 * the kind's accent: it claims neither).
 */
export function tileAccentOf(kind: TileKind, state: string): TileAccent {
  if (kind === 'lock') {
    if (state === 'locked') return 'secured'
    if (state === 'unlocked' || state === 'jammed') return 'exposed'
  }
  return TILE_KIND_ACCENT[kind]
}

/**
 * The order a surface lists KINDS in when it groups devices by kind (planning#1414): what a person
 * reaches for first, then the rest. Every kind appears once (a spec holds it to {@link TILE_KINDS}).
 */
export const TILE_KIND_DISPLAY_ORDER = [
  'light',
  'switch',
  'climate',
  'heater',
  'fan',
  'cover',
  'lock',
  'alarm',
  'siren',
  'camera',
  'media',
  'vacuum',
  'mower',
  'valve',
  'humidifier',
  'water-heater',
  'appliance',
  'pet-feeder',
  'pet-fountain',
  'group',
  'heat-pump',
  'action',
  'sensor-binary',
  'sensor-measurement',
  'weather',
  'presence',
  'energy',
  'vehicle',
  'gateway',
  'workload',
  'update',
  'notifier',
  'event-emitter',
  'image',
  'control',
  'generic',
] as const satisfies readonly TileKind[]

/** The secondary controls a kind may carry. */
export const TILE_SECONDARY_TYPES = ['level', 'speed', 'position', 'setpoint', 'modes'] as const
export type TileSecondaryType = (typeof TILE_SECONDARY_TYPES)[number]

/** The unit a setpoint is drawn in, on the tile and in the row alike: Fahrenheit when the device says so, else Celsius. */
export function tileSetpointUnit(unit: string | null): '°C' | '°F' {
  return unit === '°F' ? '°F' : '°C'
}
