/**
 * Where each action of a tile comes from in the hero model, and which tiles the
 * operator hears about by default (planning#1282).
 *
 * The hub NEVER takes a cap, a method or arguments from a client: a tile action
 * is a name, and this table says which part of the hero model carries the call.
 * `resolveTileCall` is the one place that turns (kind, action, value) into the
 * model's own {@link HeroCall}, and `projectDeviceTile` uses the same functions to
 * decide which actions a tile offers: what a tile shows and what `run` accepts
 * cannot drift apart.
 */
import {
  FAN_OSCILLATION_AXES,
  type FanOscillationAxisName,
} from '../../capabilities/fan-control.cap.js'
import { OSCILLATION_SPAN_PRESETS } from '../hero/fan-oscillation.js'
import type { Draft } from '../hero/hero-draft.js'
import {
  type HeroAction,
  type HeroCall,
  type HeroControl,
  type HeroModel,
  type HeroOscillationAxis,
  heroArgsWithValue,
} from '../hero/hero-model.js'
import type { TileIdentity } from './tile-identity.js'
import type { TileActionId, TileKind, TileValueActionId } from './tile-vocabulary.js'

/** A part of the model an action reads its call from. */
export type TileActionSource =
  | { readonly from: 'own-power'; readonly side: 'on' | 'off' }
  | { readonly from: 'row'; readonly id: string }

const ON: TileActionSource = { from: 'own-power', side: 'on' }
const OFF: TileActionSource = { from: 'own-power', side: 'off' }
const row = (id: string): TileActionSource => ({ from: 'row', id })

type SourceMap = Readonly<Partial<Record<TileActionId, readonly TileActionSource[]>>>

const POWER: SourceMap = { turnOn: [ON], turnOff: [OFF] }

/** Per kind, the sources of each action in preference order. An action absent here is never offered. */
export const TILE_ACTION_SOURCES: Readonly<Record<TileKind, SourceMap>> = {
  light: POWER,
  switch: POWER,
  fan: POWER,
  heater: POWER,
  siren: { sound: [ON], silence: [OFF] },
  lock: {
    lock: [row('lock.lock')],
    retry: [row('lock.lock')],
    unlock: [row('lock.unlock')],
  },
  cover: {
    open: [row('cover.open')],
    close: [row('cover.close')],
    stop: [row('cover.stop')],
  },
  valve: { open: [row('valve.open')], close: [row('valve.close')] },
  climate: POWER,
  alarm: {
    armAway: [row('alarm.arm.away')],
    armHome: [row('alarm.arm.home')],
    armNight: [row('alarm.arm.night')],
    disarm: [row('alarm.disarm')],
    cancel: [row('alarm.disarm')],
  },
  action: {
    run: [row('script.run'), row('automation.run'), row('button.press')],
    cancel: [row('script.stop')],
  },
  vacuum: {
    start: [row('vacuum.start')],
    resume: [row('vacuum.resume')],
    pause: [row('vacuum.pause')],
    dock: [row('vacuum.base')],
  },
  mower: {
    start: [row('mower.start')],
    resume: [row('mower.resume')],
    pause: [row('mower.pause')],
    dock: [row('mower.dock')],
  },
  media: {
    play: [row('playback.play')],
    pause: [row('playback.pause')],
    turnOn: [ON],
  },
  'sensor-binary': {},
  'sensor-measurement': {},
  camera: {},
  humidifier: { turnOn: [row('humidifier.on')], turnOff: [row('humidifier.off')] },
  'water-heater': POWER,
  appliance: {
    pause: [row('cycle.pause')],
    resume: [row('cycle.resume')],
    stop: [row('cycle.stop')],
  },
  'pet-feeder': { feed: [row('feeder.feed')], cancel: [row('feeder.cancel')] },
  'pet-fountain': { turnOn: [row('fountain.pump.on')], turnOff: [row('fountain.pump.off')] },
  vehicle: {},
  energy: {},
  weather: {},
  presence: {},
  group: POWER,
  'heat-pump': {},
  gateway: {},
  workload: {},
  update: {},
  notifier: {},
  'event-emitter': {},
  image: {},
  control: {},
  generic: {},
}

type ValueMap = Readonly<Partial<Record<TileValueActionId, string>>>

/** Per kind, the id of the model control that takes each value action. */
export const TILE_VALUE_SOURCES: Readonly<Record<TileKind, ValueMap>> = {
  light: { setLevel: 'brightness.level' },
  switch: {},
  fan: { setSpeed: 'fan.speed' },
  heater: {},
  siren: {},
  lock: {},
  cover: { setPosition: 'cover.position' },
  valve: { setPosition: 'valve.position' },
  climate: { setSetpoint: 'climate.target', setMode: 'climate.mode' },
  alarm: {},
  action: {},
  vacuum: { setMode: 'vacuum.suction' },
  mower: {},
  media: { setLevel: 'volume.level' },
  'sensor-binary': {},
  'sensor-measurement': {},
  camera: {},
  humidifier: { setMode: 'humidifier.mode' },
  'water-heater': { setSetpoint: 'water-heater.target', setMode: 'water-heater.mode' },
  appliance: {},
  'pet-feeder': {},
  'pet-fountain': {},
  vehicle: {},
  energy: {},
  weather: {},
  presence: {},
  group: {},
  'heat-pump': {},
  gateway: {},
  workload: {},
  update: {},
  notifier: {},
  'event-emitter': {},
  image: {},
  control: {},
  generic: {},
}

/** The alarm takes its mode as an arm action (or a disarm), not as a picker. */
export const ALARM_MODE_DISARMED = 'disarmed'

const controlId = (c: Draft<HeroControl>): string => (c.kind === 'action' ? c.action.id : c.id)

/** A part of the model the caller may use: a gated part is not offered. */
function usableRows(model: Draft<HeroModel>): Draft<HeroModel>['rows'] {
  return model.rows.filter((r) => !model.gated.includes(r.id))
}

/** Every control the caller may use, with the id it is named by. */
export function usableControls(model: Draft<HeroModel>): readonly Draft<HeroControl>[] {
  return usableRows(model).flatMap((r) => r.controls)
}

function findAction(model: Draft<HeroModel>, source: TileActionSource): Draft<HeroAction> | null {
  if (source.from === 'own-power') {
    const power = model.ownPower
    if (power === null || model.gated.includes('own-power')) return null
    return source.side === 'on' ? power.turnOn : power.turnOff
  }
  for (const control of usableControls(model)) {
    if (control.kind === 'action' && control.action.id === source.id) return control.action
    if (control.kind === 'toggle') {
      if (control.turnOn.id === source.id) return control.turnOn
      if (control.turnOff.id === source.id) return control.turnOff
    }
  }
  return null
}

/** The model's action behind a tile action, or `null` when it is not offered to this caller now. */
export function tileHeroAction(
  model: Draft<HeroModel>,
  kind: TileKind,
  id: TileActionId,
): Draft<HeroAction> | null {
  for (const source of TILE_ACTION_SOURCES[kind][id] ?? []) {
    const found = findAction(model, source)
    if (found !== null) return found
  }
  return null
}

/** Whether a source exists in the model but is hidden from this caller (the tile is read-only, not broken). */
export function tileActionGated(
  model: Draft<HeroModel>,
  kind: TileKind,
  id: TileActionId,
): boolean {
  return (TILE_ACTION_SOURCES[kind][id] ?? []).some((source) => {
    if (source.from === 'own-power')
      return model.ownPower !== null && model.gated.includes('own-power')
    return model.rows.some(
      (r) =>
        model.gated.includes(r.id) &&
        r.controls.some(
          (c) =>
            controlId(c) === source.id ||
            (c.kind === 'toggle' && (c.turnOn.id === source.id || c.turnOff.id === source.id)),
        ),
    )
  })
}

/** The model control that takes a value action, or `null` when absent or hidden. */
export function tileValueControl(
  model: Draft<HeroModel>,
  kind: TileKind,
  id: TileValueActionId,
): Draft<HeroControl> | null {
  const wanted = TILE_VALUE_SOURCES[kind][id]
  if (wanted === undefined) return null
  return usableControls(model).find((c) => controlId(c) === wanted) ?? null
}

/** The id prefix of an alarm's arm actions; what follows is the mode. */
export const ALARM_ARM_PREFIX = 'alarm.arm.'

/** The modes an alarm tile offers: what the model's arm actions allow, then "disarmed" when it can. */
export function alarmModes(model: Draft<HeroModel>): readonly string[] {
  const armed = usableControls(model).flatMap((c) =>
    c.kind === 'action' && c.action.id.startsWith(ALARM_ARM_PREFIX)
      ? [c.action.id.slice(ALARM_ARM_PREFIX.length)]
      : [],
  )
  const disarm = tileHeroAction(model, 'alarm', 'disarm') === null ? [] : [ALARM_MODE_DISARMED]
  return [...disarm, ...armed]
}

export type TileRefusal = 'stale' | 'invalid-value' | 'unavailable'

export type TileCallResolution =
  | {
      readonly ok: true
      readonly call: HeroCall
      readonly confirm: HeroAction['confirm']
    }
  | { readonly ok: false; readonly reason: TileRefusal }

function snapped(value: number, min: number, max: number, step: number): number | null {
  if (!Number.isFinite(value) || value < min || value > max) return null
  if (step <= 0) return value
  const snappedValue = Math.round((value - min) / step) * step + min
  return Math.min(max, Math.round(snappedValue * 1e6) / 1e6)
}

function valueCall(
  control: Draft<HeroControl>,
  value: number | string | undefined,
): TileCallResolution {
  const bad: TileCallResolution = { ok: false, reason: 'invalid-value' }
  switch (control.kind) {
    case 'slider': {
      if (typeof value !== 'number') return bad
      const v = snapped(value, control.min, control.max, control.step)
      if (v === null) return bad
      return {
        ok: true,
        call: {
          ...control.call,
          args: heroArgsWithValue(control.call.args, control.valueArg, v),
        },
        confirm: control.confirm ?? null,
      }
    }
    case 'picker': {
      if (typeof value !== 'string' || !control.options.includes(value)) return bad
      return {
        ok: true,
        call: {
          ...control.call,
          args: heroArgsWithValue(control.call.args, control.valueArg, value),
        },
        confirm: null,
      }
    }
    default:
      return { ok: false, reason: 'unavailable' }
  }
}

/**
 * The call a tile action runs, from the model as it is NOW. A plain action carries
 * no value; a value action takes the number or the option the control accepts (a
 * number is snapped to the control's step, anything outside it is refused).
 */
export function resolveTileCall(
  model: Draft<HeroModel>,
  identity: TileIdentity,
  action: TileActionId | TileValueActionId,
  value: number | string | undefined,
): TileCallResolution {
  const kind = identity.kind
  if (kind === 'alarm' && action === 'setMode') {
    if (typeof value !== 'string') return { ok: false, reason: 'invalid-value' }
    if (!alarmModes(model).includes(value)) return { ok: false, reason: 'invalid-value' }
    const found = tileHeroAction(model, 'alarm', 'disarm')
    const arm = usableControls(model).find(
      (c) => c.kind === 'action' && c.action.id === `${ALARM_ARM_PREFIX}${value}`,
    )
    const chosen =
      value === ALARM_MODE_DISARMED ? found : arm?.kind === 'action' ? arm.action : null
    return chosen === null
      ? { ok: false, reason: 'stale' }
      : { ok: true, call: chosen.call, confirm: chosen.confirm }
  }
  if (isValueAction(action)) {
    const control = tileValueControl(model, kind, action)
    return control === null ? { ok: false, reason: 'stale' } : valueCall(control, value)
  }
  const found = tileHeroAction(model, kind, action)
  return found === null
    ? { ok: false, reason: 'stale' }
    : { ok: true, call: found.call, confirm: found.confirm }
}

/** The id prefix of the oscillation controls of a fan axis (planning#1407). */
export const OSCILLATION_CONTROL_PREFIX = 'fan.oscillation.'

export const OSCILLATION_PARTS = ['span', 'from', 'to', 'angle'] as const
export type OscillationPart = (typeof OSCILLATION_PARTS)[number]

/** The control id of one axis switch (`part` absent) or one of its groups. */
export function oscillationControlId(axis: FanOscillationAxisName, part?: OscillationPart): string {
  return part === undefined
    ? `${OSCILLATION_CONTROL_PREFIX}${axis}`
    : `${OSCILLATION_CONTROL_PREFIX}${axis}.${part}`
}

interface OscillationId {
  readonly axis: FanOscillationAxisName
  readonly part: OscillationPart | null
}

function parseOscillationId(id: string): OscillationId | null {
  if (!id.startsWith(OSCILLATION_CONTROL_PREFIX)) return null
  const [axisName, part, ...rest] = id.slice(OSCILLATION_CONTROL_PREFIX.length).split('.')
  const axis = FAN_OSCILLATION_AXES.find((a) => a === axisName)
  if (axis === undefined || rest.length > 0) return null
  if (part === undefined) return { axis, part: null }
  const known = OSCILLATION_PARTS.find((p) => p === part)
  return known === undefined ? null : { axis, part: known }
}

function axisCall(
  axis: FanOscillationAxisName,
  fields: Readonly<Record<string, number | boolean>>,
): TileCallResolution {
  return {
    ok: true,
    call: { cap: 'fan-control', method: 'setOscillationAxis', args: { axis, ...fields } },
    confirm: null,
  }
}

/**
 * The call of an oscillation control, from the axes as they are NOW. The control names an intent
 * (a span, one step up, on / off / toggle); the angles are the hub's, taken from the model just
 * rebuilt, so a press made on a stale widget lands on the grid of the limits as they are today.
 */
function resolveOscillationCall(
  model: Draft<HeroModel>,
  id: OscillationId,
  value: number | string | undefined,
): TileCallResolution {
  const bad: TileCallResolution = { ok: false, reason: 'invalid-value' }
  const stale: TileCallResolution = { ok: false, reason: 'stale' }
  const axis = model.oscillation?.find((a) => a.axis === id.axis)
  if (axis === undefined || model.gated.includes('fan')) return stale
  switch (id.part) {
    case null: {
      if (axis.oscillating === null) return stale
      if (value === 'toggle') return axisCall(id.axis, { oscillating: axis.oscillating !== true })
      if (value !== 'on' && value !== 'off') return bad
      return axisCall(id.axis, { oscillating: value === 'on' })
    }
    case 'span': {
      const span = typeof value === 'string' ? Number(value) : Number.NaN
      if (!OSCILLATION_SPAN_PRESETS.includes(span)) return bad
      const chip = axis.spans.find((s) => s.span === span)
      return chip === undefined
        ? stale
        : axisCall(id.axis, { sweepFrom: chip.sweepFrom, sweepTo: chip.sweepTo })
    }
    case 'from':
    case 'to':
    case 'angle': {
      if (value !== -1 && value !== 1) return bad
      const step = steppedBy(axis, id.part)
      const target = step === null ? null : value === 1 ? step.plus : step.minus
      if (target === null) return stale
      const field = id.part === 'from' ? 'sweepFrom' : id.part === 'to' ? 'sweepTo' : 'angle'
      return axisCall(id.axis, { [field]: target })
    }
  }
}

function steppedBy(
  axis: Draft<HeroOscillationAxis>,
  part: 'from' | 'to' | 'angle',
): Draft<HeroOscillationAxis>['from'] {
  return part === 'from' ? axis.from : part === 'to' ? axis.to : axis.fixed
}

/** The controls that also take `toggle`: a fan's sweep and a player's mute, never a lock or an alarm. */
const TOGGLE_OPERAND_IDS: ReadonlySet<string> = new Set(['fan.oscillating', 'volume.mute'])

/** The toggles a plain button may press with no value: installed apps drop the operand of a button. */
const BARE_TOGGLE_IDS: ReadonlySet<string> = new Set(['volume.mute'])

/**
 * The call a DETAIL control runs, from the model as it is NOW: the control is found among the
 * controls this caller may use (`stale` when it is not offered), then its own call is built —
 * an action as is, a toggle from `on` / `off`, a slider, picker, number or text from the value
 * (a slider is snapped to its step, a picker takes only its options).
 */
export function resolveControlCall(
  model: Draft<HeroModel>,
  controlId: string,
  value: number | string | undefined,
): TileCallResolution {
  const bad: TileCallResolution = { ok: false, reason: 'invalid-value' }
  const oscillationId = parseOscillationId(controlId)
  if (oscillationId !== null) return resolveOscillationCall(model, oscillationId, value)
  for (const control of usableControls(model)) {
    switch (control.kind) {
      case 'action':
        if (control.action.id !== controlId) break
        return { ok: true, call: control.action.call, confirm: control.action.confirm }
      case 'toggle': {
        if (control.id !== controlId) break
        const flipped =
          (value === 'toggle' && TOGGLE_OPERAND_IDS.has(control.id)) ||
          (value === undefined && BARE_TOGGLE_IDS.has(control.id))
        if (value !== 'on' && value !== 'off' && !flipped) return bad
        const on = flipped ? control.on !== true : value === 'on'
        const action = on ? control.turnOn : control.turnOff
        return { ok: true, call: action.call, confirm: action.confirm }
      }
      case 'slider':
      case 'picker':
        if (control.id !== controlId) break
        return valueCall(control, value)
      case 'number':
        if (control.id !== controlId) break
        if (typeof value !== 'number' || !Number.isFinite(value)) return bad
        return {
          ok: true,
          call: {
            ...control.call,
            args: heroArgsWithValue(control.call.args, control.valueArg, value),
          },
          confirm: null,
        }
      case 'text':
        if (control.id !== controlId) break
        if (typeof value !== 'string') return bad
        return {
          ok: true,
          call: {
            ...control.call,
            args: heroArgsWithValue(control.call.args, control.valueArg, value),
          },
          confirm: null,
        }
    }
  }
  return { ok: false, reason: 'stale' }
}

const VALUE_ACTIONS: ReadonlySet<string> = new Set([
  'setLevel',
  'setSpeed',
  'setPosition',
  'setSetpoint',
  'setMode',
])

function isValueAction(action: string): action is TileValueActionId {
  return VALUE_ACTIONS.has(action)
}

/**
 * A tile the operator has not decided on is shown in a camera's notification when the
 * kind is one the operator listed: lights, switches, buttons and linked actions;
 * locks, gates, garages and alarms behind an unlock. Everything else is off.
 */
export const TILE_NOTIFICATION_DEFAULT: Readonly<Record<TileKind, boolean>> = {
  light: true,
  switch: true,
  fan: false,
  heater: false,
  siren: false,
  lock: true,
  cover: false,
  valve: false,
  climate: false,
  alarm: true,
  action: true,
  vacuum: false,
  mower: false,
  media: false,
  'sensor-binary': false,
  'sensor-measurement': false,
  camera: false,
  humidifier: false,
  'water-heater': false,
  appliance: false,
  'pet-feeder': false,
  'pet-fountain': false,
  vehicle: false,
  energy: false,
  weather: false,
  presence: false,
  group: false,
  'heat-pump': false,
  gateway: false,
  workload: false,
  update: false,
  notifier: false,
  'event-emitter': false,
  image: false,
  control: false,
  generic: false,
}

/**
 * The covers a person walks or drives through: a gate, a garage and a motorised door. The ONE list
 * (planning#1422): they ask before they move on every surface, a locked phone may not drive them,
 * and they are in a camera's notification by default.
 */
export const TILE_GUARDED_COVER_ROLES: readonly string[] = ['gate', 'garage', 'door']

/** The kinds a locked phone may not drive, with the capability whose call is that kind's. */
const TILE_GUARDED_KIND_CAPS: Readonly<Record<string, string>> = {
  lock: 'lock-control',
  alarm: 'alarm-panel',
}

/**
 * Whether a CALL is one a locked phone may not make: a lock's or an alarm's, on whatever device
 * exposes it (a detail control of a non-guarded device can carry one). Same vocabulary as
 * {@link tileGuarded}; a gate, garage or door cover is guarded by its device role, not by its call.
 */
export function callGuarded(call: { readonly cap: string }): boolean {
  return Object.values(TILE_GUARDED_KIND_CAPS).includes(call.cap)
}

/** A tile a locked phone may not drive: a lock, a gate, garage or door cover, an alarm. */
export function tileGuarded(identity: TileIdentity): boolean {
  if (identity.kind in TILE_GUARDED_KIND_CAPS) return true
  return identity.kind === 'cover' && TILE_GUARDED_COVER_ROLES.includes(identity.role)
}

/** Whether a tile is in a camera's notification before the operator chose. */
export function tileNotificationDefault(identity: TileIdentity): boolean {
  if (identity.kind === 'cover') return TILE_GUARDED_COVER_ROLES.includes(identity.role)
  return TILE_NOTIFICATION_DEFAULT[identity.kind]
}
