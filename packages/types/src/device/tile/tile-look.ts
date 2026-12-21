/**
 * The ONE table that says how a tile looks (planning#1282): for every kind, role
 * and state, the tone, the animation, the primary action and the confirmation it
 * asks. The admin hero reads the same table when the hero model names its tile
 * state, so the scene card and a tile never disagree on a tone.
 *
 * `unknown` is muted with no action (never drawn as off, D315/D393) and `offline`
 * is muted with no action, for every kind.
 *
 * `tile-contract-vectors.json` is the operator-approved table as DATA; a spec
 * holds this one to it row for row, and the viewer's glyph generator imports the
 * same vectors.
 */
import type { HeroTone } from '../hero/hero-state.js'
import type {
  TileActionId,
  TileAnimation,
  TileConfirm,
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
  }
}

const MUTED: TileStateLook = look('muted')
const pulse: LookOptions = { animation: 'pulse' }

/** Position covers share one lifecycle; a window, gate or door has no `partial`, and a garage or gate asks before opening. */
function coverLook(garageConfirm: boolean) {
  const closing = garageConfirm ? { confirm: 'garage-close' as const } : {}
  return {
    open: look('primary', 'close', closing),
    partial: look('primary', 'close', closing),
    closed: look('muted', 'open', garageConfirm ? { confirm: 'garage-open' } : {}),
    moving: look('primary', 'stop', pulse),
    unknown: MUTED,
    offline: MUTED,
  } as const
}

function noPartial(garageConfirm: boolean) {
  const { partial: _partial, ...rest } = coverLook(garageConfirm)
  return rest
}

function robotLook() {
  return {
    docked: look('muted', 'start'),
    active: look('primary', 'pause', pulse),
    paused: look('warning', 'resume'),
    returning: look('info', 'dock'),
    error: look('danger'),
    unknown: MUTED,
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

function poweredLook() {
  return {
    off: look('muted', 'turnOn'),
    heating: look('primary', 'turnOff'),
    idle: look('muted', 'turnOff'),
    unknown: MUTED,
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
      unknown: MUTED,
      offline: MUTED,
    },
  },
  switch: {
    plug: {
      on: look('primary', 'turnOff'),
      off: look('muted', 'turnOn'),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  fan: {
    fan: {
      on: look('primary', 'turnOff', { animation: 'spin' }),
      off: look('muted', 'turnOn'),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  heater: { heater: poweredLook() },
  siren: {
    siren: {
      silent: look('muted', 'sound', { confirm: 'siren' }),
      sounding: look('danger', 'silence', pulse),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  lock: {
    lock: {
      locked: look('success', 'unlock', { confirm: 'unlock' }),
      unlocked: look('warning', 'lock'),
      jammed: look('danger', 'retry'),
      moving: look('primary', null, pulse),
      unknown: MUTED,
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
    door: noPartial(false),
  },
  valve: {
    valve: {
      closed: look('muted', 'open'),
      open: look('primary', 'close'),
      moving: look('primary', null, pulse),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  climate: {
    climate: {
      off: look('muted', 'turnOn'),
      heat: look('primary', 'turnOff'),
      cool: look('info', 'turnOff'),
      idle: look('muted', 'turnOff'),
      unknown: MUTED,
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
      unknown: MUTED,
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
      unknown: MUTED,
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
      active: look('info', 'turnOff'),
      idle: look('muted', 'turnOff'),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  'water-heater': { 'water-heater': poweredLook() },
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
      running: look('info', 'turnOff'),
      error: look('danger'),
      unknown: MUTED,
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
      unknown: MUTED,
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
