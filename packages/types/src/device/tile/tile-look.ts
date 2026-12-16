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
  return {
    open: look('primary', 'close'),
    partial: look('primary', 'close'),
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
  heater: {
    heater: {
      off: look('muted', 'turnOn'),
      heating: look('primary', 'turnOff'),
      idle: look('muted', 'turnOff'),
      unknown: MUTED,
      offline: MUTED,
    },
  },
  siren: {
    siren: {
      silent: MUTED,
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
  },
  'sensor-measurement': {
    temperature: {
      normal: look('info'),
      high: look('warning'),
      critical: look('danger', null, pulse),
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
  heater: [{ type: 'setpoint' }],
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
