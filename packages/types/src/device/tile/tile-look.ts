/**
 * The ONE table that says how a tile looks (planning#1282): for every kind, role
 * and state, the tone, the animation, the primary action and the confirmation it
 * asks. The admin hero reads the same table when the hero model names its tile
 * state, so the scene card and a tile never disagree on a tone.
 *
 * `unknown` is muted and never drawn as off (D315/D393): it has NO `primary` (a state nobody knows
 * has no "next" direction), but a kind with two directions carries them as a `pair` with no side
 * selected (planning#1465, D1224): on and off, lock and unlock, open stop and close, start and
 * dock, the alarm's modes. `offline` is muted with no action, for every kind.
 *
 * `heat` is only for a state that says the device is heating: a thermostat in heat and a heater that
 * is on. The state word of a water heater or a heat pump says only that it is on, which is amber.
 *
 * Two tones are not in the table (`tileToneOf`): a climate device that is on takes the colour of its
 * MODE whatever it is doing (planning#1639, D1275), and a water heater or a heat pump that is on takes the tone
 * of what it is known to be doing (`heating-activity.ts`): `heat` while it heats, `info` while it
 * cools.
 *
 * `tile-contract-vectors.json` is the operator-approved table as DATA; a spec
 * holds this one to it row for row, and the viewer's glyph generator imports the
 * same vectors.
 */
import { climateSceneModeOf } from '../hero/climate-view.js'
import type { HeroSceneMode } from '../hero/hero-scene.js'
import type { HeroTone } from '../hero/hero-state.js'
import type {
  TileActionId,
  TileAnimation,
  TileConfirm,
  TileHeatActivity,
  TileKind,
  TileRolesOf,
  TileSecondaryType,
  TileStatesOf,
} from './tile-vocabulary.js'
import { TILE_KINDS } from './tile-vocabulary.js'

export interface TileStateLook {
  readonly tone: HeroTone
  readonly animation: TileAnimation
  readonly primary: TileActionId | null
  readonly confirm: TileConfirm | null
  /**
   * The directions a state offers side by side, none selected; the projection keeps the ones the
   * device supports. An `unknown` row carries one (planning#1465), and so does a jammed lock
   * (planning#1540), whose list row then offers both ways instead of its primary. Only an `unknown`
   * tile sends it as `tile.pair`: a jammed one keeps its primary there.
   */
  readonly pair?: readonly TileActionId[]
}

export type TileLookTable = {
  readonly [K in TileKind]: {
    readonly [R in TileRolesOf<K>]: {
      readonly [S in TileStatesOf<K, R>]: TileStateLook
    }
  }
}

interface LookOptions {
  readonly animation?: TileAnimation
  readonly confirm?: TileConfirm
  readonly pair?: readonly TileActionId[]
}

function look(
  tone: HeroTone,
  primary: TileActionId | null = null,
  o: LookOptions = {},
): TileStateLook {
  return {
    tone,
    animation: o.animation ?? 'none',
    primary,
    confirm: o.confirm ?? null,
    ...(o.pair === undefined ? {} : { pair: o.pair }),
  }
}

const MUTED: TileStateLook = look('muted')

/** An unknown state of a kind with two directions: muted, no primary, both directions as a pair. */
function unknownOf(...pair: TileActionId[]): TileStateLook {
  return look('muted', null, { pair })
}

const POWER_PAIR = ['turnOn', 'turnOff'] as const satisfies readonly TileActionId[]
const UNKNOWN_POWER = unknownOf(...POWER_PAIR)
const pulse: LookOptions = { animation: 'pulse' }

/** Position covers share one lifecycle; a window, gate or door has no `partial`, and a garage, gate or door asks before it moves. */
function coverLook(asks: boolean) {
  const closing = asks ? { confirm: 'garage-close' as const } : {}
  return {
    open: look('primary', 'close', closing),
    partial: look('primary', 'close', closing),
    closed: look('muted', 'open', asks ? { confirm: 'garage-open' } : {}),
    moving: look('primary', 'stop', pulse),
    unknown: unknownOf('open', 'stop', 'close'),
    offline: MUTED,
  } as const
}

function noPartial(asks: boolean) {
  const { partial: _partial, ...rest } = coverLook(asks)
  return rest
}

function robotLook() {
  return {
    docked: look('muted', 'start'),
    active: look('primary', 'pause', pulse),
    paused: look('warning', 'resume'),
    returning: look('info', 'dock'),
    error: look('danger'),
    unknown: unknownOf('start', 'dock'),
    offline: MUTED,
  } as const
}

function actionLook() {
  return {
    ready: look('info', 'run'),
    running: look('primary', null, pulse),
    failed: look('danger', 'run'),
    unknown: MUTED,
    offline: MUTED,
  } as const
}

/** A washer, dryer or dishwasher: only what the appliance's own controls can do (pause, resume). */
function cycleLook() {
  return {
    idle: MUTED,
    running: look('primary', 'pause', pulse),
    paused: look('warning', 'resume'),
    done: look('success'),
    error: look('danger'),
    unknown: MUTED,
    offline: MUTED,
  } as const
}

/** A device with an off and an on; `onTone` is the tone of its on state. */
function poweredLook(onTone: HeroTone) {
  return {
    off: look('muted', 'turnOn'),
    heating: look(onTone, 'turnOff'),
    idle: look('muted', 'turnOff'),
    unknown: UNKNOWN_POWER,
    offline: MUTED,
  } as const
}

/** A device that is simply there: its connection is its state. */
function onlineLook() {
  return {
    online: look('info'),
    unknown: MUTED,
    offline: MUTED,
  } as const
}

function presenceLook() {
  return {
    home: look('success'),
    away: look('muted'),
    unknown: MUTED,
    offline: MUTED,
  } as const
}

/** A reading with no band of its own: normal, or nothing. */
function readingLook() {
  return {
    normal: look('info'),
    unknown: MUTED,
    offline: MUTED,
  } as const
}

function temperatureLook() {
  return {
    normal: look('info'),
    high: look('warning'),
    critical: look('danger', null, pulse),
    unknown: MUTED,
    offline: MUTED,
  } as const
}

function controlLook() {
  return { ready: look('info'), unknown: MUTED, offline: MUTED } as const
}

export const TILE_LOOK: TileLookTable = {
  light: {
    light: {
      on: look('primary', 'turnOff'),
      off: look('muted', 'turnOn'),
      unknown: UNKNOWN_POWER,
      offline: MUTED,
    },
  },
  switch: {
    plug: {
      on: look('primary', 'turnOff'),
      off: look('muted', 'turnOn'),
      unknown: UNKNOWN_POWER,
      offline: MUTED,
    },
  },
  fan: {
    fan: {
      on: look('primary', 'turnOff', { animation: 'spin' }),
      off: look('muted', 'turnOn'),
      unknown: UNKNOWN_POWER,
      offline: MUTED,
    },
  },
  heater: { heater: poweredLook('heat') },
  siren: {
    siren: {
      silent: look('muted', 'sound', { confirm: 'siren' }),
      sounding: look('danger', 'silence', pulse),
      unknown: unknownOf('sound', 'silence'),
      offline: MUTED,
    },
  },
  lock: {
    lock: {
      locked: look('success', 'unlock', { confirm: 'unlock' }),
      unlocked: look('warning', 'lock'),
      jammed: look('danger', 'retry', { pair: ['lock', 'unlock'] }),
      moving: look('primary', null, pulse),
      unknown: unknownOf('lock', 'unlock'),
      offline: MUTED,
    },
  },
  cover: {
    shutter: coverLook(false),
    blind: coverLook(false),
    curtain: coverLook(false),
    awning: coverLook(false),
    window: noPartial(false),
    garage: coverLook(true),
    gate: noPartial(true),
    door: noPartial(true),
  },
  valve: {
    valve: {
      closed: look('muted', 'open'),
      open: look('primary', 'close'),
      moving: look('primary', null, pulse),
      unknown: unknownOf('open', 'close'),
      offline: MUTED,
    },
  },
  climate: {
    climate: {
      off: look('muted', 'turnOn'),
      heat: look('heat', 'turnOff'),
      cool: look('info', 'turnOff'),
      idle: look('muted', 'turnOff'),
      unknown: UNKNOWN_POWER,
      offline: MUTED,
    },
  },
  alarm: {
    alarm: {
      disarmed: look('muted', 'armAway'),
      armed_home: look('success', 'disarm', { confirm: 'disarm' }),
      armed_away: look('success', 'disarm', { confirm: 'disarm' }),
      armed_night: look('success', 'disarm', { confirm: 'disarm' }),
      arming: look('warning', 'cancel', pulse),
      triggered: look('danger', 'disarm', {
        animation: 'pulse',
        confirm: 'disarm',
      }),
      unknown: unknownOf('armAway', 'armHome', 'armNight', 'disarm'),
      offline: MUTED,
    },
  },
  action: { button: actionLook(), scene: actionLook(), script: actionLook() },
  vacuum: { vacuum: robotLook() },
  mower: { mower: robotLook() },
  media: {
    media: {
      off: look('muted', 'turnOn'),
      paused: look('muted', 'play'),
      playing: look('primary', 'pause'),
      unknown: unknownOf('play', 'pause'),
      offline: MUTED,
    },
  },
  'sensor-binary': {
    leak: {
      dry: look('success'),
      wet: look('danger', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
    smoke: {
      clear: look('success'),
      smoke: look('danger', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
    contact: {
      closed: MUTED,
      open: look('primary'),
      unknown: MUTED,
      offline: MUTED,
    },
    motion: {
      clear: MUTED,
      motion: look('primary', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
    tamper: {
      clear: MUTED,
      tampered: look('danger', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
    vibration: {
      still: MUTED,
      vibration: look('warning', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
    connectivity: {
      disconnected: look('warning'),
      connected: look('success'),
      unknown: MUTED,
      offline: MUTED,
    },
    sound: {
      quiet: MUTED,
      sound: look('primary', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
    binary: {
      inactive: MUTED,
      active: look('primary'),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  'sensor-measurement': {
    temperature: temperatureLook(),
    ambient: temperatureLook(),
    humidity: readingLook(),
    pressure: readingLook(),
    illuminance: readingLook(),
    wind: readingLook(),
    rain: readingLook(),
    uv: readingLook(),
    'solar-radiation': readingLook(),
    'soil-moisture': readingLook(),
    power: readingLook(),
    energy: readingLook(),
    voltage: readingLook(),
    current: readingLook(),
    battery: readingLook(),
    numeric: readingLook(),
    enum: readingLook(),
    timestamp: readingLook(),
    'air-quality': {
      good: look('success'),
      moderate: look('warning'),
      poor: look('danger'),
      unhealthy: look('danger', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  camera: {
    camera: {
      idle: look('muted', 'snapshot'),
      recording: look('info', 'snapshot'),
      detection: look('primary', 'snapshot', pulse),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  humidifier: {
    humidifier: {
      off: look('muted', 'turnOn'),
      on: look('primary', 'turnOff'),
      active: look('primary', 'turnOff'),
      idle: look('muted', 'turnOff'),
      unknown: UNKNOWN_POWER,
      offline: MUTED,
    },
  },
  'water-heater': { 'water-heater': poweredLook('primary') },
  appliance: { washer: cycleLook(), dryer: cycleLook(), dishwasher: cycleLook() },
  'pet-feeder': {
    feeder: {
      ready: look('info', 'feed'),
      feeding: look('primary', 'cancel', pulse),
      low: look('warning', 'feed'),
      error: look('danger'),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  'pet-fountain': {
    fountain: {
      off: look('muted', 'turnOn'),
      running: look('primary', 'turnOff'),
      error: look('danger'),
      unknown: UNKNOWN_POWER,
      offline: MUTED,
    },
  },
  vehicle: { vehicle: onlineLook() },
  energy: { system: onlineLook() },
  weather: { station: onlineLook(), forecast: onlineLook() },
  presence: { person: presenceLook(), phone: presenceLook() },
  group: {
    group: {
      on: look('primary', 'turnOff'),
      off: look('muted', 'turnOn'),
      unknown: UNKNOWN_POWER,
      offline: MUTED,
    },
  },
  'heat-pump': {
    'heat-pump': {
      idle: MUTED,
      running: look('primary'),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  gateway: { gateway: { online: look('success'), unknown: MUTED, offline: MUTED } },
  workload: {
    workload: {
      running: look('success'),
      paused: look('warning'),
      stopped: MUTED,
      changing: look('info', null, pulse),
      crashed: look('danger'),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  update: {
    update: {
      current: look('success'),
      available: look('info'),
      installing: look('primary', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  notifier: { notifier: { ready: look('info'), unknown: MUTED, offline: MUTED } },
  'event-emitter': { 'event-emitter': { listening: look('info'), unknown: MUTED, offline: MUTED } },
  image: { image: { ready: look('info'), empty: MUTED, unknown: MUTED, offline: MUTED } },
  control: {
    number: controlLook(),
    select: controlLook(),
    text: controlLook(),
    'date-time': controlLook(),
  },
  generic: {
    generic: {
      on: look('primary'),
      off: MUTED,
      unknown: MUTED,
      offline: MUTED,
    },
  },
}

/** One secondary control a kind carries, before the device says which ones it offers. */
export type TileSecondarySpec =
  | { readonly type: Exclude<TileSecondaryType, 'modes'> }
  | { readonly type: 'modes'; readonly options: readonly string[] }

const POSITION: readonly TileSecondarySpec[] = [{ type: 'position' }]

/** The secondary controls each kind may offer (a tile carries the ones the device really has). */
export const TILE_SECONDARY: Readonly<Record<TileKind, readonly TileSecondarySpec[]>> = {
  light: [{ type: 'level' }],
  switch: [],
  fan: [{ type: 'speed' }],
  heater: [],
  siren: [],
  lock: [],
  cover: POSITION,
  valve: POSITION,
  climate: [{ type: 'setpoint' }, { type: 'modes', options: ['off', 'heat', 'cool', 'auto'] }],
  alarm: [{ type: 'modes', options: ['disarmed', 'home', 'away', 'night'] }],
  action: [],
  vacuum: [{ type: 'modes', options: ['quiet', 'standard', 'turbo'] }],
  mower: [],
  media: [{ type: 'level' }],
  'sensor-binary': [],
  'sensor-measurement': [],
  camera: [],
  humidifier: [{ type: 'modes', options: [] }],
  'water-heater': [{ type: 'setpoint' }, { type: 'modes', options: [] }],
  appliance: [],
  'pet-feeder': [],
  'pet-fountain': [],
  vehicle: [],
  energy: [],
  weather: [],
  presence: [],
  group: [],
  'heat-pump': [],
  gateway: [],
  workload: [],
  update: [],
  notifier: [],
  'event-emitter': [],
  image: [],
  control: [],
  generic: [],
}

/** The look of one state; `null` when the role does not have that state (a window is never `partial`). */
export function tileLookOf(kind: string, role: string, state: string): TileStateLook | null {
  const roles: Readonly<
    Record<string, Readonly<Record<string, Readonly<Record<string, TileStateLook>>>>>
  > = TILE_LOOK
  return roles[kind]?.[role]?.[state] ?? null
}

/** Every row of the table, flattened: what the contract spec compares to the vectors. */
export interface TileLookRow extends TileStateLook {
  readonly kind: TileKind
  readonly role: string
  readonly state: string
}

export function tileLookRows(): readonly TileLookRow[] {
  return TILE_KINDS.flatMap((kind) => {
    const roles: Readonly<Record<string, Readonly<Record<string, TileStateLook>>>> = TILE_LOOK[kind]
    return Object.entries(roles).flatMap(([role, states]) =>
      Object.entries(states).map(([state, value]) => ({
        kind,
        role,
        state,
        ...value,
      })),
    )
  })
}

/** The kinds a person can drive: some state of the kind has a primary action. A scene is not lit, it is run. */
const COMMANDABLE_KINDS: ReadonlySet<TileKind> = new Set(
  tileLookRows()
    .filter((row) => row.primary !== null && row.kind !== 'action')
    .map((row) => row.kind),
)

/** The states of a thermostat that is on: each one is drawn in the colour of the device's mode. */
const CLIMATE_ON_STATES: ReadonlySet<string> = new Set(['heat', 'cool', 'idle'])

/** The colour of a climate device's mode (planning#1639, D1275); the other scene modes are not a thermostat's. */
const CLIMATE_MODE_TONE: Readonly<Partial<Record<HeroSceneMode, HeroTone>>> = {
  heat: 'heat',
  cool: 'info',
  dry: 'info',
  fan: 'info',
  auto: 'primary',
}

/** The modes in which a climate device that neither heats nor cools is waiting, and so is not lit. */
const CLIMATE_WAITING_MODES: ReadonlySet<HeroSceneMode> = new Set<HeroSceneMode>(['heat', 'cool'])

/** The states in which a water heater or a heat pump is on, and so takes the tone of what it does. */
const ACTIVITY_STATES: Readonly<Partial<Record<TileKind, string>>> = {
  'water-heater': 'heating',
  'heat-pump': 'running',
}

const ACTIVITY_TONE: Readonly<Record<TileHeatActivity, HeroTone>> = {
  heat: 'heat',
  cool: 'info',
  idle: 'muted',
}

/**
 * The tone a tile, its hero card and its row are drawn in (planning#1422): the table's tone, except
 * for a climate device that is on, which has the colour of its mode whether it heats, cools or waits
 * (heat; cool, dry and fan-only in `info`; auto and heat/cool in amber), and for a water heater or a heat pump whose activity is known. The state word
 * does not change. Off, unknown and offline keep the table's tone.
 */
export function tileToneOf(
  kind: TileKind,
  state: string,
  tableTone: HeroTone,
  mode: HeroSceneMode | null,
  activity?: TileHeatActivity,
): HeroTone {
  if (activity !== undefined && ACTIVITY_STATES[kind] === state) return ACTIVITY_TONE[activity]
  if (kind !== 'climate' || mode === null || !CLIMATE_ON_STATES.has(state)) return tableTone
  return CLIMATE_MODE_TONE[mode] ?? tableTone
}

const LIT_TONES: ReadonlySet<HeroTone> = new Set([
  'primary',
  'heat',
  'success',
  'warning',
  'danger',
])

/** What decides whether a tile is lit: its look and, for a climate device, its mode. */
export interface TileLitInput {
  readonly kind: TileKind
  readonly state: string
  readonly tone: HeroTone
  readonly primary: TileActionId | null
  readonly mode: HeroSceneMode | null
}

/**
 * Whether a tile is drawn LIT (planning#1422): a solid icon tile and a solid primary button in the
 * state's own tone, on a neutral cell. A muted state is never lit, and `info` is lit only while the
 * device is running (its primary turns it off). A reading or a scene is never lit: the colour
 * is reserved for a device a person can drive (a jammed lock or a triggered alarm is lit in danger).
 *
 * A thermostat in heat or cool that REPORTS it is not heating or cooling keeps its colour and is not
 * lit (planning#1639, D1275). One that does not say what it is doing has the state of its mode, never
 * `idle`, so it stays lit: not known is not waiting (D393).
 */
export function tileLitOf(input: TileLitInput): boolean {
  const { kind, state, tone, primary, mode } = input
  if (!COMMANDABLE_KINDS.has(kind)) return false
  const waiting =
    kind === 'climate' && state === 'idle' && mode !== null && CLIMATE_WAITING_MODES.has(mode)
  if (waiting) return false
  if (tone === 'info') return primary === 'turnOff'
  return LIT_TONES.has(tone)
}

/** What a camera's quick control reads of a device: the family and the state word it was listed with. */
export interface CameraControlToneInput {
  readonly family: 'switch' | 'lock' | 'cover' | 'siren' | 'button' | 'climate' | 'water-heater'
  /** The state word of the entry; `null` when the state is not known. */
  readonly state: string | null
  /** What a water heater that is on is doing, when its temperatures say it. */
  readonly activity?: TileHeatActivity | undefined
}

/**
 * The tone a camera control chip is drawn in (planning#1414), from the SAME table as the tile so a
 * chip and a tile never disagree: a chip no longer reads the raw state word to guess a colour.
 * An unknown state is muted.
 */
export function cameraControlToneOf(input: CameraControlToneInput): HeroTone {
  const { family, state } = input
  if (family === 'button') return tileLookOf('action', 'button', 'ready')?.tone ?? 'muted'
  if (state === null) return 'muted'
  const row = ((): readonly [string, string, string] | null => {
    switch (family) {
      case 'switch':
        return ['switch', 'plug', state]
      case 'lock':
        return ['lock', 'lock', state]
      case 'cover':
        return ['cover', 'shutter', state]
      case 'siren':
        return ['siren', 'siren', state === 'active' ? 'sounding' : 'silent']
      // The entry's word is the device's MODE (planning#1524), which is what gives the colour.
      case 'climate':
        return ['climate', 'climate', state === 'off' ? 'off' : 'idle']
      case 'water-heater':
        return ['water-heater', 'water-heater', state === 'off' ? 'off' : 'heating']
    }
  })()
  if (row === null) return 'muted'
  const tableTone = tileLookOf(row[0], row[1], row[2])?.tone ?? 'muted'
  if (family === 'climate') {
    return tileToneOf('climate', row[2], tableTone, climateSceneModeOf(state))
  }
  return family === 'water-heater'
    ? tileToneOf('water-heater', row[2], tableTone, null, input.activity)
    : tableTone
}
