/**
 * `projectDeviceTile`: a hero model reduced to one TILE (planning#1282). Pure, a
 * sibling of `projectDeviceRow`: it selects from the model and computes nothing the
 * model could not say. A fact it lacked (a lock that is jammed, a cover half open)
 * is added to the model as `tileState`, never guessed here.
 *
 * One table decides the look: `TILE_LOOK` gives the tone, animation, primary
 * action and confirmation of a (kind, role, state). The actions a tile OFFERS come
 * from the same sources `run` executes (`tile-sources.ts`).
 */
import { heroEnglish, heroPhrase, heroValue, type Draft } from '../hero/hero-draft.js'
import type { HeroMeasurementQuantity } from '../hero/hero-measurement.js'
import type { HeroControl, HeroModel } from '../hero/hero-model.js'
import { heroRemoteOpen } from '../hero/hero-row.js'
import { phraseText, type Phrase } from '../../i18n/phrase.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import { tileIdentityOf, tileStateOf, type TileIdentity } from './tile-identity.js'
import { tileLookOf, TILE_SECONDARY, type TileSecondarySpec } from './tile-look.js'
import {
  DEVICE_TILE_VERSION,
  type DeviceTile,
  type TileActivity,
  type DeviceTileDraft,
  type TileActionDraft,
  type TileNotification,
  type TileRef,
  type TileSecondaryDraft,
  type TileText,
} from './tile-schema.js'
import {
  alarmModes,
  tileActionGated,
  tileGuarded,
  tileHeroAction,
  tileNotificationDefault,
  tileValueControl,
  usableControls,
  ALARM_MODE_DISARMED,
} from './tile-sources.js'
import {
  TILE_GLYPH_KEYS,
  TILE_SHAPE_OF_KIND,
  type TileActionId,
  type TileGlyphKey,
  type TileKind,
} from './tile-vocabulary.js'
import type { IconKey } from '../icon-catalog.js'
import { deviceIconKey } from '../device-icon.js'
import { DeviceType } from '../device-type.js'

/** What the projection needs besides the model. */
export interface TileProjectionContext {
  readonly ref: TileRef
  /** The device `run()` is called with. */
  readonly authority: number
  /** Ms epoch of the last state change. */
  readonly at: number
  /** The operator's own icon, when one was picked. */
  readonly iconOverride?: IconKey
  /** The device is bound to `intercom` (`hasIntercomBinding`). */
  readonly talk: boolean
  /** The camera's notification choice; only given when the caller asked for it. */
  readonly notification?: TileNotification
}

/** One literal phrase per action: the catalog extraction reads literals, never a built key. */
const ACTION_LABELS: Readonly<Record<TileActionId, Phrase>> = {
  turnOn: heroPhrase('tile.action.turnOn', 'Turn on'),
  turnOff: heroPhrase('tile.action.turnOff', 'Turn off'),
  lock: heroPhrase('tile.action.lock', 'Lock'),
  unlock: heroPhrase('tile.action.unlock', 'Unlock'),
  retry: heroPhrase('tile.action.retry', 'Retry'),
  open: heroPhrase('tile.action.open', 'Open'),
  close: heroPhrase('tile.action.close', 'Close'),
  stop: heroPhrase('tile.action.stop', 'Stop'),
  silence: heroPhrase('tile.action.silence', 'Silence'),
  sound: heroPhrase('tile.action.sound', 'Sound'),
  feed: heroPhrase('tile.action.feed', 'Feed'),
  armAway: heroPhrase('tile.action.armAway', 'Arm away'),
  armHome: heroPhrase('tile.action.armHome', 'Arm home'),
  armNight: heroPhrase('tile.action.armNight', 'Arm night'),
  disarm: heroPhrase('tile.action.disarm', 'Disarm'),
  cancel: heroPhrase('tile.action.cancel', 'Cancel'),
  run: heroPhrase('tile.action.run', 'Run'),
  start: heroPhrase('tile.action.start', 'Start'),
  pause: heroPhrase('tile.action.pause', 'Pause'),
  resume: heroPhrase('tile.action.resume', 'Resume'),
  dock: heroPhrase('tile.action.dock', 'Dock'),
  play: heroPhrase('tile.action.play', 'Play'),
  snapshot: heroPhrase('tile.action.snapshot', 'Snapshot'),
}

function defaultLabel(id: TileActionId): Phrase {
  return ACTION_LABELS[id]
}

/** A tile never runs these through the hub: the client draws or opens them. */
const LOCAL_ACTIONS: ReadonlySet<TileActionId> = new Set(['snapshot'])

const OFFLINE_STATES: ReadonlySet<string> = new Set(['offline', 'unknown'])

function primaryOf(
  model: Draft<HeroModel>,
  identity: TileIdentity,
  id: TileActionId | null,
  confirm: TileActionDraft['confirm'],
): { readonly action: TileActionDraft | null; readonly gated: boolean } {
  if (id === null) return { action: null, gated: false }
  if (LOCAL_ACTIONS.has(id)) {
    return {
      action: {
        id,
        label: defaultLabel(id),
        confirm,
        needsInput: false,
        local: true,
      },
      gated: false,
    }
  }
  const found = tileHeroAction(model, identity.kind, id)
  if (found !== null) {
    return {
      action: {
        id,
        label: found.label,
        confirm,
        needsInput: false,
        local: false,
      },
      gated: false,
    }
  }
  if (tileActionGated(model, identity.kind, id)) return { action: null, gated: true }
  // A panel that asks for a code offers no control at all: the tile says so, the client opens the app.
  if (identity.kind === 'alarm' && model.rows.every((r) => r.controls.length === 0)) {
    return {
      action: {
        id,
        label: defaultLabel(id),
        confirm,
        needsInput: true,
        local: false,
      },
      gated: false,
    }
  }
  return { action: null, gated: false }
}

function control(
  model: Draft<HeroModel>,
  kind: TileKind,
  id: Parameters<typeof tileValueControl>[2],
) {
  return tileValueControl(model, kind, id)
}

function percentOf(c: Draft<HeroControl> | null): number | null {
  return c?.kind === 'slider' && c.value !== null ? Math.round(c.value) : null
}

function optionLabel(c: Extract<Draft<HeroControl>, { kind: 'picker' }>, value: string): Phrase {
  return c.optionLabels?.[value] ?? heroValue(value)
}

function secondaryOf(
  model: Draft<HeroModel>,
  identity: TileIdentity,
  spec: TileSecondarySpec,
): TileSecondaryDraft | null {
  const kind = identity.kind
  switch (spec.type) {
    case 'level': {
      const c = control(model, kind, 'setLevel')
      if (c?.kind !== 'slider') return null
      return {
        type: 'level',
        value: percentOf(c),
        step: Math.max(1, Math.round(c.step)),
      }
    }
    case 'speed': {
      const c = control(model, kind, 'setSpeed')
      if (c?.kind !== 'slider') return null
      return { type: 'speed', value: percentOf(c), steps: null }
    }
    case 'position': {
      const c = control(model, kind, 'setPosition')
      if (c?.kind !== 'slider') return null
      const canStop = tileHeroAction(model, kind, 'stop') !== null
      return { type: 'position', value: percentOf(c), canStop }
    }
    case 'setpoint': {
      const c = control(model, kind, 'setSetpoint')
      if (c?.kind !== 'slider') return null
      const unit = c.unit === '°F' ? '°F' : '°C'
      return {
        type: 'setpoint',
        value: c.value,
        unit,
        min: c.min,
        max: c.max,
        step: c.step,
      }
    }
    case 'modes':
      return modesOf(model, identity)
  }
}

function modesOf(model: Draft<HeroModel>, identity: TileIdentity): TileSecondaryDraft | null {
  if (identity.kind === 'alarm') {
    const options = alarmModes(model).slice(0, 8)
    if (options.length === 0) return null
    const state = model.tileState?.state ?? null
    const current =
      state === 'disarmed'
        ? ALARM_MODE_DISARMED
        : state === 'armed_home'
          ? 'home'
          : state === 'armed_away'
            ? 'away'
            : state === 'armed_night'
              ? 'night'
              : null
    return {
      type: 'modes',
      current,
      options: options.map((value) => ({
        value,
        label: value === ALARM_MODE_DISARMED ? defaultLabel('disarm') : armLabelOf(model, value),
      })),
    }
  }
  const c = control(model, identity.kind, 'setMode')
  if (c?.kind !== 'picker' || c.options.length === 0) return null
  return {
    type: 'modes',
    current: c.current,
    options: c.options.slice(0, 8).map((value) => ({ value, label: optionLabel(c, value) })),
  }
}

/** The reading a non-sensor kind leads with, by quantity: a weather station's headline is its outdoor temperature. */
const LEAD_QUANTITY: Readonly<Partial<Record<TileKind, HeroMeasurementQuantity>>> = {
  weather: 'temperature',
}

function valueOf(model: Draft<HeroModel>, identity: TileIdentity): Phrase | null {
  const quantity = LEAD_QUANTITY[identity.kind]
  const m =
    identity.kind === 'sensor-measurement'
      ? model.measurement
      : quantity === undefined
        ? undefined
        : model.measurements?.find((x) => x.quantity === quantity)
  if (m === undefined) return null
  return m.unit === null ? m.value : heroValue(`${heroEnglish(m.value)} ${m.unit}`)
}

/** The glyph of an identity: the closed list's entry named `kind.role`, else the generic one. */
/** The label of the model's own `alarm.arm.<mode>` action: the tile says what the hero says. */
function armLabelOf(model: Draft<HeroModel>, mode: string): Phrase {
  const found = usableControls(model).find(
    (c) => c.kind === 'action' && c.action.id === `alarm.arm.${mode}`,
  )
  return found?.kind === 'action' ? found.action.label : heroValue(mode)
}

function glyphOf(identity: TileIdentity): TileGlyphKey {
  const name = `${identity.kind}.${identity.role}`
  return TILE_GLYPH_KEYS.find((key) => key === name) ?? 'generic.generic'
}

/**
 * What a device is RUNNING, as a job: an appliance program, where the hero says `running` AND a
 * side tile gives its end clock time (`at`), with the scene's level as progress. A cover that is
 * moving is `running` to the hero too, and is not a job: with no end clock it carries no activity.
 * Nothing is guessed: a level the model does not give, or gives as 0 (a fan with no reported
 * speed is 0), leaves `progress` absent.
 */
export function activityOf(model: Draft<HeroModel>): TileActivity | undefined {
  if (model.state !== 'running') return undefined
  const ends = [...model.sideTiles.left, ...model.sideTiles.right].find((t) => t.at !== undefined)
  if (ends?.at === undefined) return undefined
  const level = model.scene.level
  return {
    running: true,
    endsAt: ends.at,
    ...(level !== null && level > 0 ? { progress: level } : {}),
  }
}

export function projectDeviceTile(
  model: Draft<HeroModel>,
  ctx: TileProjectionContext,
): DeviceTileDraft {
  const identity = tileIdentityOf(model.type, model.role)
  const state = tileStateOf(identity, model.state, model.tileState)
  const look = tileLookOf(identity.kind, identity.role, state)
  const live = !OFFLINE_STATES.has(state)
  const primary = live
    ? primaryOf(model, identity, look?.primary ?? null, look?.confirm ?? null)
    : { action: null, gated: false }
  const secondary = live
    ? TILE_SECONDARY[identity.kind]
        .flatMap((spec) => {
          const s = secondaryOf(model, identity, spec)
          return s === null ? [] : [s]
        })
        .slice(0, 2)
    : []
  const glyph = glyphOf(identity)
  const activity = activityOf(model)
  const remote = heroRemoteOpen(model) !== null
  return {
    v: DEVICE_TILE_VERSION,
    ref: ctx.ref,
    authority: ctx.authority,
    kind: identity.kind,
    role: identity.role,
    shape: TILE_SHAPE_OF_KIND[identity.kind],
    state,
    tone: look?.tone ?? 'muted',
    animation: look?.animation ?? 'none',
    glyph,
    icon: ctx.iconOverride ?? model.look.icon,
    iconOverridden: ctx.iconOverride !== undefined,
    name: model.name,
    stateText: model.title,
    value: valueOf(model, identity),
    stateAssumed: model.stateAssumed,
    primary: primary.action,
    primaryGated: primary.gated,
    secondary,
    guarded: tileGuarded(identity),
    talk: ctx.talk,
    ...(remote ? { remote: true as const } : {}),
    ...(ctx.notification === undefined ? {} : { notification: ctx.notification }),
    ...(activity === undefined ? {} : { activity }),
    at: ctx.at,
  }
}

/** What a camera's linked action needs to be a tile. */
export interface LinkedActionTileInput {
  readonly actionId: string
  readonly name: string
  readonly needsInput: boolean
  /** The camera the action is linked to: the tile's `authority`. */
  readonly cameraId: number
  readonly at: number
  readonly notification?: TileNotification
}

/**
 * The tile of an action a camera links: a scene that is always ready and runs on one tap.
 * An action is no device, so nothing is read for it and it is never unknown or offline.
 */
export function projectLinkedActionTile(input: LinkedActionTileInput): DeviceTileDraft {
  const look = tileLookOf('action', 'scene', 'ready')
  return {
    v: DEVICE_TILE_VERSION,
    ref: { kind: 'action', actionId: input.actionId },
    authority: input.cameraId,
    kind: 'action',
    role: 'scene',
    shape: TILE_SHAPE_OF_KIND.action,
    state: 'ready',
    tone: look?.tone ?? 'info',
    animation: look?.animation ?? 'none',
    glyph: 'action.scene',
    icon: deviceIconKey(DeviceType.Script, null),
    iconOverridden: false,
    name: input.name,
    stateText: heroPhrase('tile.action.ready', 'Ready'),
    value: null,
    stateAssumed: false,
    primary: {
      id: 'run',
      label: defaultLabel('run'),
      confirm: null,
      needsInput: input.needsInput,
      local: false,
    },
    primaryGated: false,
    secondary: [],
    guarded: false,
    talk: false,
    ...(input.notification === undefined ? {} : { notification: input.notification }),
    at: input.at,
  }
}

/** Whether an unchosen tile of this device is in a camera's notification. */
export function tileDefaultShown(model: Draft<HeroModel>): boolean {
  return tileNotificationDefault(tileIdentityOf(model.type, model.role))
}

/** Whether a model offers the caller any control at all (a tile with none is read-only). */
export function tileHasControls(model: Draft<HeroModel>): boolean {
  return (
    usableControls(model).length > 0 ||
    (model.ownPower !== null && !model.gated.includes('own-power'))
  )
}

/** A phrase as the wire text of the caller's language. */
export function resolveTileText(p: Phrase, lookup: CatalogLookup): TileText {
  const params: Record<string, string> = {}
  for (const [name, value] of Object.entries(p.params ?? {})) {
    params[name] = typeof value === 'string' ? value : phraseText(value, lookup)
  }
  return { key: p.key, params, text: phraseText(p, lookup) }
}

/** The wire tile: every phrase rendered in the language `lookup` serves. */
export function resolveDeviceTile(draft: DeviceTileDraft, lookup: CatalogLookup): DeviceTile {
  return {
    ...draft,
    stateText: resolveTileText(draft.stateText, lookup),
    value: draft.value === null ? null : resolveTileText(draft.value, lookup),
    primary:
      draft.primary === null
        ? null
        : { ...draft.primary, label: resolveTileText(draft.primary.label, lookup) },
    secondary: draft.secondary.map((s) =>
      s.type === 'modes'
        ? {
            ...s,
            options: s.options.map((o) => ({
              value: o.value,
              label: resolveTileText(o.label, lookup),
            })),
          }
        : s,
    ),
  }
}
