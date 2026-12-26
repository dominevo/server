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
import { tileThermalOf } from './device-thermal.js'
import { tileOscillationOf } from './oscillation-view.js'
import { heroEnglish, heroPhrase, heroValue, type Draft } from '../hero/hero-draft.js'
import type { HeroMeasurementQuantity } from '../hero/hero-measurement.js'
import type { HeroControl, HeroModel } from '../hero/hero-model.js'
import { heroRemoteOpen } from '../hero/hero-row.js'
import { phraseText, type Phrase } from '../../i18n/phrase.js'
import type { CatalogLookup } from '../../i18n/translation.js'
import { tileIdentityOf, tileStateOf, type TileIdentity } from './tile-identity.js'
import { projectRowActions, confirmOfAction } from './tile-row-actions.js'
import {
  tileLitOf,
  tileLookOf,
  tileToneOf,
  TILE_SECONDARY,
  type TileSecondarySpec,
} from './tile-look.js'
import {
  controlValueKey,
  measurementValueKey,
  sideValueKey,
  TILE_CONTROL_LABELS,
  TILE_MEASUREMENT_LABELS,
  TILE_SECONDARY_MAX,
  TILE_SECONDARY_VALUE_ACTION,
  TILE_TOGGLE_GROUPS,
  TILE_TOGGLE_HEADS,
  type TileChoice,
  type TileChoiceControlOf,
  type TileChoiceOptionsDraft,
  type TileChoiceValueOf,
  type TileControlCall,
  type TileControlCalls,
} from './tile-choice.js'
import { LEVEL_READING_LABELS } from './level-words.js'
import {
  DEVICE_TILE_VERSION,
  type DeviceTile,
  type TileActivity,
  TILE_SECONDARY_UNIT,
  type DeviceTileDraft,
  type TileThermal,
  type TileActionDraft,
  type TileNotification,
  type TileRef,
  type TileRowActionOf,
  type TileRowPart,
  type TileRowPartDraft,
  type TileRowUnit,
  type TileRowUnitDraft,
  type TileSecondaryDraft,
  type TileText,
} from './tile-schema.js'
import {
  ALARM_ARM_PREFIX,
  TILE_ACTION_SOURCES,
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
  TILE_ACTION_IDS,
  TILE_GLYPH_KEYS,
  TILE_SHAPE_OF_KIND,
  type TileActionId,
  type TileGlyphKey,
  type TileKind,
  type TileValueActionId,
  TILE_TOGGLE_ACTIONS,
  tileAccentOf,
  tileActionOpposite,
  tileSetpointUnit,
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
  /** What the operator chose for this device's tile (planning#1420); absent = automatic. */
  readonly choice?: TileChoice | null | undefined
  /**
   * The value the CALLER picked for themselves (planning#1543), read at every level: a person who may
   * only look still reads the level of a light. Absent = the value of `choice`, which a view-only
   * model leaves automatic when it is a control's reading.
   */
  readonly ownValue?: TileChoiceValueOf<Phrase> | undefined
  /**
   * The container whose choice the tile was drawn with, when the tile stands in for it
   * (`TileRequest.choiceFrom`): a client hands it back on the detail and the run so they agree.
   */
  readonly choiceFrom?: number | undefined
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

/** The action with the one that undoes it, when it has one (planning#1414). */
function withOpposite(action: TileActionDraft): TileActionDraft {
  const opposite = tileActionOpposite(action.id)
  return opposite === undefined ? action : { ...action, opposite }
}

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
      action: withOpposite({
        id,
        label: found.label,
        confirm,
        needsInput: false,
        local: false,
      }),
      gated: false,
    }
  }
  if (tileActionGated(model, identity.kind, id)) return { action: null, gated: true }
  // A panel that asks for a code offers no control at all: the tile says so, the client opens the app.
  if (identity.kind === 'alarm' && model.rows.every((r) => r.controls.length === 0)) {
    return {
      action: withOpposite({
        id,
        label: defaultLabel(id),
        confirm,
        needsInput: true,
        local: false,
      }),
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
        unit: TILE_SECONDARY_UNIT,
      }
    }
    case 'speed': {
      const c = control(model, kind, 'setSpeed')
      if (c?.kind !== 'slider') return null
      return { type: 'speed', value: percentOf(c), steps: null, unit: TILE_SECONDARY_UNIT }
    }
    case 'position': {
      const c = control(model, kind, 'setPosition')
      if (c?.kind !== 'slider') return null
      const canStop = tileHeroAction(model, kind, 'stop') !== null
      return { type: 'position', value: percentOf(c), canStop, openValue: 100, closedValue: 0 }
    }
    case 'setpoint': {
      const c = control(model, kind, 'setSetpoint')
      if (c?.kind !== 'slider') return null
      const unit = tileSetpointUnit(c.unit)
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

/**
 * The model's temperatures as the tile carries them: numbers in `unit`. Absent when the model
 * names none (only a kind that leads with its own temperature does, `leadsWithOwnTemperature`).
 */
function thermalOf(model: Draft<HeroModel>): TileThermal | undefined {
  return tileThermalOf(model.thermal)
}

/** The measured temperature written with the unit its number is in; `null` when not reported. */
function measuredText(thermal: TileThermal): string | null {
  return thermal.current === null ? null : `${thermal.current} ${thermal.unit}`
}

/** The measured temperature as a tile says it; `null` when it was not reported. */
function thermalValue(thermal: TileThermal): Phrase | null {
  const text = measuredText(thermal)
  return text === null ? null : heroValue(text)
}

/**
 * Whether the tile's value IS the measured temperature of `tile.thermal`: true for the automatic
 * value, false when the operator chose another one or nothing was measured.
 */
export function tileLeadsWithMeasured(tile: DeviceTile): boolean {
  const thermal = tile.thermal
  if (thermal === undefined || tile.value === null) return false
  const measured = measuredText(thermal)
  return measured !== null && tile.value.text === measured
}

function valueOf(model: Draft<HeroModel>, identity: TileIdentity): Phrase | null {
  // A model carries `thermal` only for a kind that leads with the temperature it measures
  // (climate, water heater): that temperature is the value, never the target.
  const thermal = thermalOf(model)
  if (thermal !== undefined) return thermalValue(thermal)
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

/** What the device offers the tile to lead with, before any choice is applied. */
export interface TileChoiceParts {
  readonly values: readonly TileChoiceValueOf<Phrase>[]
  readonly controls: readonly TileChoiceControlOf<Phrase>[]
  /** Every secondary control the device has, unsliced, by value action id. */
  readonly secondaries: readonly { readonly id: string; readonly draft: TileSecondaryDraft }[]
}

function measurementPhrase(m: Draft<HeroMeasurementOf>): Phrase {
  return m.unit === null ? m.value : heroValue(`${heroEnglish(m.value)} ${m.unit}`)
}
type HeroMeasurementOf = NonNullable<HeroModel['measurement']>

function secondaryDisplay(s: TileSecondaryDraft): Phrase | null {
  switch (s.type) {
    case 'level':
    case 'speed':
    case 'position':
      return s.value === null ? null : heroValue(`${s.value}%`)
    case 'setpoint':
      return s.value === null ? null : heroValue(`${s.value}${s.unit}`)
    case 'modes':
      return s.options.find((o) => o.value === s.current)?.label ?? null
  }
}

/** The quantity's own label, a reading label when the hero vocabulary has one. */
function quantityLabel(quantity: string): Phrase | null {
  const own: Readonly<Record<string, Phrase | undefined>> = LEVEL_READING_LABELS
  return own[quantity] ?? TILE_MEASUREMENT_LABELS[quantity] ?? null
}

/** Everything the device offers a tile choice, from the model alone (no state, no look). */
export function tileChoiceParts(model: Draft<HeroModel>, identity: TileIdentity): TileChoiceParts {
  const secondaries = TILE_SECONDARY[identity.kind].flatMap((spec) => {
    const draft = secondaryOf(model, identity, spec)
    return draft === null ? [] : [{ id: TILE_SECONDARY_VALUE_ACTION[draft.type], draft }]
  })
  const values: TileChoiceValueOf<Phrase>[] = []
  const measurements = model.measurements ?? (model.measurement ? [model.measurement] : [])
  for (const m of measurements) {
    const label = quantityLabel(m.quantity)
    if (label !== null)
      values.push({ key: measurementValueKey(m.quantity), label, display: measurementPhrase(m) })
  }
  for (const s of secondaries) {
    values.push({
      key: controlValueKey(TILE_SECONDARY_VALUE_ACTION[s.draft.type]),
      label: TILE_CONTROL_LABELS[s.id] ?? heroValue(s.id),
      display: secondaryDisplay(s.draft),
    })
  }
  for (const side of [...model.sideTiles.left, ...model.sideTiles.right]) {
    const key = sideValueKey(side.label.key)
    if (!values.some((v) => v.key === key))
      values.push({ key, label: side.label, display: side.value })
  }
  const controls: TileChoiceControlOf<Phrase>[] = []
  for (const head of TILE_TOGGLE_HEADS) {
    if (TILE_ACTION_SOURCES[identity.kind][head] === undefined) continue
    const members = TILE_TOGGLE_GROUPS[head] ?? []
    const usable = members.some((m) => tileHeroAction(model, identity.kind, m) !== null)
    if (!usable) continue
    controls.push({
      id: head,
      kind: 'toggle',
      label: TILE_CONTROL_LABELS[head] ?? heroValue(head),
      slots: ['primary'],
    })
  }
  for (const s of secondaries) {
    controls.push({
      id: s.id,
      kind: s.draft.type === 'modes' ? 'modes' : 'stepper',
      label: TILE_CONTROL_LABELS[s.id] ?? heroValue(s.id),
      slots: ['secondary'],
    })
  }
  return { values, controls, secondaries }
}

/** The commands behind each control the device offers now, whatever the caller's level. */
export function tileControlCalls(model: Draft<HeroModel>): readonly TileControlCalls[] {
  const open: Draft<HeroModel> = { ...model, gated: [] }
  const identity = tileIdentityOf(model.type, model.role)
  const actionCall = (id: TileActionId): readonly TileControlCall[] => {
    const found = tileHeroAction(open, identity.kind, id)
    return found === null ? [] : [{ cap: found.call.cap, method: found.call.method }]
  }
  const valueCalls = (id: TileValueActionId): readonly TileControlCall[] => {
    // An alarm takes its mode as an arm action or a disarm, not as a picker.
    if (identity.kind === 'alarm') {
      const arms = usableControls(open).flatMap((c) =>
        c.kind === 'action' && c.action.id.startsWith(ALARM_ARM_PREFIX)
          ? [{ cap: c.action.call.cap, method: c.action.call.method }]
          : [],
      )
      return [...actionCall('disarm'), ...arms]
    }
    const control = tileValueControl(open, identity.kind, id)
    return control === null || !('call' in control)
      ? []
      : [{ cap: control.call.cap, method: control.call.method }]
  }
  const { controls, secondaries } = tileChoiceParts(open, identity)
  return controls.map(({ id }) => {
    const value = secondaries.find((s) => s.id === id)
    const calls =
      value === undefined
        ? (TILE_TOGGLE_GROUPS[id] ?? []).flatMap(actionCall)
        : valueCalls(TILE_SECONDARY_VALUE_ACTION[value.draft.type])
    return {
      id,
      calls: calls.filter(
        (c, i) => calls.findIndex((o) => o.cap === c.cap && o.method === c.method) === i,
      ),
    }
  })
}

/** The keys of `choice` the device does not offer, judged as if the caller could act (gating is no staleness). */
export function staleTileChoiceKeys(
  model: Draft<HeroModel>,
  choice: TileChoice | null | undefined,
): readonly string[] {
  if (choice === null || choice === undefined) return []
  const identity = tileIdentityOf(model.type, model.role)
  const parts = tileChoiceParts({ ...model, gated: [] }, identity)
  const stale: string[] = []
  if (choice.primaryValue !== undefined && !parts.values.some((v) => v.key === choice.primaryValue))
    stale.push(choice.primaryValue)
  if (
    choice.primaryControl !== undefined &&
    !parts.controls.some((c) => c.id === choice.primaryControl && c.slots.includes('primary'))
  )
    stale.push(choice.primaryControl)
  for (const id of choice.secondaryControls ?? []) {
    if (!parts.controls.some((c) => c.id === id && c.slots.includes('secondary'))) stale.push(id)
  }
  return stale
}

/**
 * The hero a choice leads with: the chosen measurement becomes `measurement` and comes first in
 * `measurements`. Anything else the hero draws is unaffected.
 */
export function applyChoiceToHero(
  model: Draft<HeroModel>,
  choice: TileChoice | null | undefined,
): Draft<HeroModel> {
  const key = choice?.primaryValue
  const all = model.measurements
  if (key === undefined || all === undefined) return model
  const chosen = all.find((m) => measurementValueKey(m.quantity) === key)
  if (chosen === undefined) return model
  return {
    ...model,
    measurement: chosen,
    measurements: [chosen, ...all.filter((m) => m !== chosen)],
  }
}

/**
 * An unknown state offers both directions with none selected (planning#1465): the look names which,
 * the model says which the device supports and the caller may run. A stored primary control only
 * ORDERS the pair (its group first); it never narrows it. Fewer than two actions is no pair.
 */
function unknownPairOf(
  model: Draft<HeroModel>,
  identity: TileIdentity,
  state: string,
  ids: readonly TileActionId[] | undefined,
  choice: TileChoice | null,
  parts: TileChoiceParts,
): readonly TileActionDraft[] {
  if (state !== 'unknown' || ids === undefined) return []
  const chosen = parts.controls.find(
    (c) => c.id === choice?.primaryControl && c.slots.includes('primary'),
  )
  const first = chosen === undefined ? [] : (TILE_TOGGLE_GROUPS[chosen.id] ?? [])
  const ordered = [
    ...ids.filter((id) => first.includes(id)),
    ...ids.filter((id) => !first.includes(id)),
  ]
  return ordered.flatMap((id) => {
    const found = primaryOf(model, identity, id, confirmOfAction(identity, id))
    return found.action === null || found.action.needsInput ? [] : [found.action]
  })
}

export function projectDeviceTile(
  model: Draft<HeroModel>,
  ctx: TileProjectionContext,
): DeviceTileDraft {
  const identity = tileIdentityOf(model.type, model.role)
  const state = tileStateOf(identity, model.state, model.tileState)
  const look = tileLookOf(identity.kind, identity.role, state)
  const live = !OFFLINE_STATES.has(state)
  const parts = tileChoiceParts(model, identity)
  const choice = ctx.choice ?? null
  const chosenControl =
    choice?.primaryControl === undefined
      ? undefined
      : parts.controls.find((c) => c.id === choice.primaryControl && c.slots.includes('primary'))
  const automaticPrimary = look?.primary ?? null
  const swapsPrimary =
    chosenControl !== undefined &&
    automaticPrimary !== null &&
    !(TILE_TOGGLE_GROUPS[chosenControl.id] ?? []).includes(automaticPrimary)
  const automatic = live
    ? primaryOf(model, identity, automaticPrimary, look?.confirm ?? null)
    : { action: null, gated: false }
  let primary = automatic
  if (live && swapsPrimary) {
    const head = TILE_ACTION_IDS.find((id) => id === chosenControl.id)
    // The head, else the command of its group the state offers: Start and pause is Pause on a robot that returns.
    const offered = (TILE_TOGGLE_GROUPS[chosenControl.id] ?? []).filter(
      (id) => id !== head && tileHeroAction(model, identity.kind, id) !== null,
    )
    const promoted = [...(head === undefined ? [] : [head]), ...offered]
      .map((id) => primaryOf(model, identity, id, confirmOfAction(identity, id)))
      .find((p) => p.action !== null || p.gated)
    if (promoted !== undefined) primary = promoted
  }
  const chosenValue =
    ctx.ownValue ??
    (choice?.primaryValue === undefined
      ? undefined
      : parts.values.find((v) => v.key === choice.primaryValue))
  const chosenSecondary = choice?.secondaryControls
  const picked =
    chosenSecondary === undefined
      ? []
      : chosenSecondary.flatMap((id) => {
          const found = parts.secondaries.find((s) => s.id === id)
          return found === undefined ? [] : [found.draft]
        })
  const useChosenSecondary =
    chosenSecondary !== undefined && (chosenSecondary.length === 0 || picked.length > 0)
  const secondary = live
    ? useChosenSecondary
      ? picked.slice(0, TILE_SECONDARY_MAX)
      : parts.secondaries.map((s) => s.draft).slice(0, TILE_SECONDARY_MAX)
    : []
  const rowActions =
    live || state === 'unknown' ? projectRowActions({ model, identity, state, look, choice }) : []
  const pair = unknownPairOf(model, identity, state, look?.pair, choice, parts)
  const oscillation = live && identity.kind === 'fan' ? tileOscillationOf(model) : undefined
  const doing = model.tileState?.kind === identity.kind ? model.tileState.activity : undefined
  const tone = tileToneOf(identity.kind, state, look?.tone ?? 'muted', model.scene.mode, doing)
  const glyph = glyphOf(identity)
  const activity = activityOf(model)
  const remote = heroRemoteOpen(model) !== null
  const thermal = thermalOf(model)
  return {
    v: DEVICE_TILE_VERSION,
    ref: ctx.ref,
    authority: ctx.authority,
    kind: identity.kind,
    role: identity.role,
    shape: TILE_SHAPE_OF_KIND[identity.kind],
    state,
    tone,
    animation: look?.animation ?? 'none',
    glyph,
    icon: ctx.iconOverride ?? model.look.icon,
    iconOverridden: ctx.iconOverride !== undefined,
    name: model.name,
    stateText: model.title,
    value: chosenValue === undefined ? valueOf(model, identity) : chosenValue.display,
    stateAssumed: model.stateAssumed,
    primary: primary.action,
    primaryGated: primary.gated,
    accent: tileAccentOf(identity.kind, state),
    lit:
      live &&
      tileLitOf({
        kind: identity.kind,
        state,
        tone,
        primary: look?.primary ?? null,
        mode: model.scene.mode,
      }),
    ...(primary.action !== null && TILE_TOGGLE_ACTIONS.includes(primary.action.id)
      ? { primaryToggle: true as const }
      : {}),
    ...(pair.length >= 2 ? { pair } : {}),
    ...(rowActions.length > 0 ? { rowActions } : {}),
    ...(oscillation === undefined ? {} : { oscillation }),
    secondary,
    ...(thermal === undefined ? {} : { thermal }),
    guarded: tileGuarded(identity),
    talk: ctx.talk,
    ...(remote ? { remote: true as const } : {}),
    ...(ctx.notification === undefined ? {} : { notification: ctx.notification }),
    ...(activity === undefined ? {} : { activity }),
    ...(ctx.choiceFrom === undefined ? {} : { choiceFrom: ctx.choiceFrom }),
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

function resolveRowAction(
  a: TileRowActionOf<Phrase>,
  lookup: CatalogLookup,
): TileRowActionOf<TileText> {
  return { ...a, label: resolveTileText(a.label, lookup) }
}

function resolveRowPart(p: TileRowPartDraft, lookup: CatalogLookup): TileRowPart {
  switch (p.type) {
    case 'action':
      return { ...p, label: resolveTileText(p.label, lookup) }
    case 'toggle':
      return {
        ...p,
        turnOn: resolveRowAction(p.turnOn, lookup),
        turnOff: resolveRowAction(p.turnOff, lookup),
      }
    case 'stepper':
      return {
        ...p,
        minus: { ...p.minus, label: resolveTileText(p.minus.label, lookup) },
        plus: { ...p.plus, label: resolveTileText(p.plus.label, lookup) },
      }
    case 'choice':
      return {
        ...p,
        label: resolveTileText(p.label, lookup),
        options: p.options.map((o) => ({
          value: o.value,
          label: resolveTileText(o.label, lookup),
        })),
      }
  }
}

function resolveRowUnit(u: TileRowUnitDraft, lookup: CatalogLookup): TileRowUnit {
  return { ...u, parts: u.parts.map((p) => resolveRowPart(p, lookup)) }
}

/** The wire tile: every phrase rendered in the language `lookup` serves. */
export function resolveDeviceTile(draft: DeviceTileDraft, lookup: CatalogLookup): DeviceTile {
  const { pair, rowActions, ...rest } = draft
  return {
    ...rest,
    stateText: resolveTileText(draft.stateText, lookup),
    value: draft.value === null ? null : resolveTileText(draft.value, lookup),
    primary:
      draft.primary === null
        ? null
        : { ...draft.primary, label: resolveTileText(draft.primary.label, lookup) },
    ...(pair === undefined
      ? {}
      : { pair: pair.map((a) => ({ ...a, label: resolveTileText(a.label, lookup) })) }),
    ...(rowActions === undefined
      ? {}
      : { rowActions: rowActions.map((u) => resolveRowUnit(u, lookup)) }),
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

/** The measurement key the automatic rules lead a kind with, when one does. */
function automaticValueKey(model: Draft<HeroModel>, identity: TileIdentity): string | null {
  if (identity.kind === 'sensor-measurement' && model.measurement !== undefined)
    return measurementValueKey(model.measurement.quantity)
  const lead = LEAD_QUANTITY[identity.kind]
  return lead === undefined ? null : measurementValueKey(lead)
}

/**
 * What a picker needs for one device: the candidates, the stored choice with its stale keys, and
 * what the automatic rules pick now (the tile is projected WITHOUT the choice for that).
 */
export function tileChoiceOptions(
  model: Draft<HeroModel>,
  ctx: TileProjectionContext,
  stored: TileChoice | null,
): TileChoiceOptionsDraft {
  const identity = tileIdentityOf(model.type, model.role)
  const parts = tileChoiceParts(model, identity)
  const plain = projectDeviceTile(model, { ...ctx, choice: null })
  const autoKey = automaticValueKey(model, identity)
  const autoValue = parts.values.find((v) => v.key === autoKey) ?? null
  const autoHead =
    plain.primary === null
      ? undefined
      : TILE_TOGGLE_HEADS.find((h) =>
          (TILE_TOGGLE_GROUPS[h] ?? []).includes(plain.primary?.id ?? 'snapshot'),
        )
  return {
    deviceId: ctx.authority,
    stored,
    stale: staleTileChoiceKeys(model, stored),
    values: parts.values,
    controls: parts.controls,
    automatic: {
      value:
        autoValue ??
        (plain.value === null
          ? null
          : { key: autoKey ?? '', label: heroValue(''), display: plain.value }),
      primaryControl: parts.controls.find((c) => c.id === autoHead) ?? null,
      secondaryControls: plain.secondary.map((x) => TILE_SECONDARY_VALUE_ACTION[x.type]),
    },
  }
}
