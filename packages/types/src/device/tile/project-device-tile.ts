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
import type { HeroControl, HeroModel } from '../hero/hero-model.js'
import { phraseText, type Phrase } from '../../i18n/phrase.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import { tileIdentityOf, tileStateOf, type TileIdentity } from './tile-identity.js'
import { tileLookOf, TILE_SECONDARY, type TileSecondarySpec } from './tile-look.js'
import {
  DEVICE_TILE_VERSION,
  type DeviceTile,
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
  type TileActionId,
  type TileGlyphKey,
  type TileKind,
} from './tile-vocabulary.js'
import type { IconKey } from '../icon-catalog.js'

/** What the projection needs besides the model. */
export interface TileProjectionContext {
  readonly ref: TileRef
  /** The device `run()` is called with. */
  readonly authority: number
  /** Ms epoch of the last state change. */
  readonly at: number
  /** The operator's own icon, when one was picked. */
  readonly iconOverride?: IconKey
  /** The camera's notification choice; only given when the caller asked for it. */
  readonly notification?: TileNotification
}

const DEFAULT_LABELS: Readonly<Record<TileActionId, string>> = {
  turnOn: 'Turn on',
  turnOff: 'Turn off',
  lock: 'Lock',
  unlock: 'Unlock',
  retry: 'Retry',
  open: 'Open',
  close: 'Close',
  stop: 'Stop',
  silence: 'Silence',
  armAway: 'Arm away',
  armHome: 'Arm home',
  armNight: 'Arm night',
  disarm: 'Disarm',
  cancel: 'Cancel',
  run: 'Run',
  start: 'Start',
  pause: 'Pause',
  resume: 'Resume',
  dock: 'Dock',
  play: 'Play',
  snapshot: 'Snapshot',
}

function defaultLabel(id: TileActionId): Phrase {
  return heroPhrase(`tile.action.${id}`, DEFAULT_LABELS[id])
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
        label:
          value === ALARM_MODE_DISARMED
            ? defaultLabel('disarm')
            : heroPhrase(`tile.mode.${value}`, value.charAt(0).toUpperCase() + value.slice(1)),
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

function valueOf(model: Draft<HeroModel>, identity: TileIdentity): Phrase | null {
  if (identity.kind !== 'sensor-measurement') return null
  const m = model.measurement
  if (m === undefined) return null
  return m.unit === null ? m.value : heroValue(`${heroEnglish(m.value)} ${m.unit}`)
}

/** The glyph of an identity: the closed list's entry named `kind.role`, else the generic one. */
function glyphOf(identity: TileIdentity): TileGlyphKey {
  const name = `${identity.kind}.${identity.role}`
  return TILE_GLYPH_KEYS.find((key) => key === name) ?? 'generic.generic'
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
  return {
    v: DEVICE_TILE_VERSION,
    ref: ctx.ref,
    authority: ctx.authority,
    kind: identity.kind,
    role: identity.role,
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
    ...(ctx.notification === undefined ? {} : { notification: ctx.notification }),
    at: ctx.at,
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

function textOf(p: Phrase, lookup: CatalogLookup): TileText {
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
    stateText: textOf(draft.stateText, lookup),
    value: draft.value === null ? null : textOf(draft.value, lookup),
    primary:
      draft.primary === null
        ? null
        : { ...draft.primary, label: textOf(draft.primary.label, lookup) },
    secondary: draft.secondary.map((s) =>
      s.type === 'modes'
        ? {
            ...s,
            options: s.options.map((o) => ({
              value: o.value,
              label: textOf(o.label, lookup),
            })),
          }
        : s,
    ),
  }
}
