/**
 * The secondary actions of a device's ROW, in priority order (planning#1422, D1224): what a row has
 * room for after the state and the primary. Pure, a sibling of `projectDeviceTile`, which calls it.
 *
 * Nothing here is a second command table. Every part names something the hero model already offers:
 * a tile action (`TILE_ACTION_SOURCES`), a value control (`TILE_VALUE_SOURCES`) or a control of the
 * detail (a toggle, a momentary action), found among the controls THIS caller may use. An action the
 * device does not support, or the caller may not run, is simply absent. A part runs through
 * `deviceTiles.run` or `deviceTiles.runControl`, which resolve it from the model as it is then.
 *
 * Order is priority: a renderer short of width drops whole units from the end, never a `keep` one.
 * A unit is parts that stay together (minus, value, plus; start and dock; previous and next).
 * The operator's stored choice (planning#1420) leads: the unit of the chosen primary control first,
 * then the chosen secondary controls in the order given, then the rest as they were.
 */

import type { Phrase } from '../../i18n/phrase.js'
import { type Draft, heroPhrase } from '../hero/hero-draft.js'
import type { HeroAction, HeroControl, HeroModel } from '../hero/hero-model.js'
import { LEVEL_ACTION_ICONS, levelIcon } from './level-icons.js'
import { oscillationAxesOf } from './oscillation-view.js'
import { TILE_TOGGLE_GROUPS, TILE_TOGGLE_HEADS, type TileChoice } from './tile-choice.js'
import { controlAskOf } from './tile-confirm.js'
import type { TileIdentity } from './tile-identity.js'
import { type TileStateLook, tileLookRows } from './tile-look.js'
import type { TileRowActionOf, TileRowPartDraft, TileRowUnitDraft } from './tile-schema.js'
import {
  oscillationControlId,
  TILE_ACTION_SOURCES,
  tileHeroAction,
  tileValueControl,
  usableControls,
} from './tile-sources.js'
import {
  type TileActionId,
  type TileConfirm,
  type TileValueActionId,
  tileSetpointUnit,
} from './tile-vocabulary.js'

type RowAction = TileRowActionOf<Phrase>

/** What a tap on a - or + moves a level, a speed or a position (their own `step` is 1). */
const BUTTON_STEP_PERCENT = 10
const PERCENT = '%'

const LESS = heroPhrase('tile.row.less', 'Less')
const MORE = heroPhrase('tile.row.more', 'More')

/** What the row projection reads of a tile. */
export interface TileRowInput {
  readonly model: Draft<HeroModel>
  readonly identity: TileIdentity
  readonly state: string
  readonly look: TileStateLook | null
  readonly choice: TileChoice | null
}

/** The first look row of (kind, role) whose primary is `action`: the confirmation it carries. */
export function confirmOfAction(identity: TileIdentity, action: TileActionId): TileConfirm | null {
  const row = tileLookRows().find(
    (r) => r.kind === identity.kind && r.role === identity.role && r.primary === action,
  )
  return row?.confirm ?? null
}

/** The toggle head of this kind a tile action belongs to (the key a stored choice names it by). */
function headOf(kind: TileIdentity['kind'], action: TileActionId): string {
  return (
    TILE_TOGGLE_HEADS.find(
      (head) =>
        TILE_ACTION_SOURCES[kind][head] !== undefined &&
        (TILE_TOGGLE_GROUPS[head] ?? []).includes(action),
    ) ?? action
  )
}

interface Lead {
  readonly id: TileActionId
  readonly action: RowAction
}

function tileAction(input: TileRowInput, id: TileActionId): Lead | null {
  const found = tileHeroAction(input.model, input.identity.kind, id)
  if (found === null) return null
  return {
    id,
    action: {
      command: { via: 'run', action: id },
      label: found.label,
      icon: LEVEL_ACTION_ICONS[id],
      confirm: confirmOfAction(input.identity, id),
      needsInput: false,
    },
  }
}

function rowActionOf(
  identity: TileIdentity,
  action: Draft<HeroAction>,
  command: RowAction['command'],
): RowAction {
  const { confirm, opensDevice } = controlAskOf(identity, action.id, action.confirm)
  return {
    command,
    label: action.label,
    icon: levelIcon(action.icon),
    confirm,
    needsInput: opensDevice,
  }
}

function controlOf(model: Draft<HeroModel>, id: string): Draft<HeroControl> | null {
  return (
    usableControls(model).find((c) => (c.kind === 'action' ? c.action.id === id : c.id === id)) ??
    null
  )
}

/** A control of the detail that is a plain action. */
function controlAction(input: TileRowInput, id: string): readonly TileRowPartDraft[] {
  const found = controlOf(input.model, id)
  if (found?.kind !== 'action') return []
  return [
    {
      type: 'action',
      ...rowActionOf(input.identity, found.action, { via: 'control', control: id }),
    },
  ]
}

/** A control of the detail that is a toggle, or the momentary action standing in for it. */
function toggleControl(input: TileRowInput, id: string): readonly TileRowPartDraft[] {
  const found = controlOf(input.model, id)
  if (found?.kind === 'action') return controlAction(input, id)
  if (found?.kind !== 'toggle') return []
  return [
    {
      type: 'toggle',
      on: found.on,
      turnOn: rowActionOf(input.identity, found.turnOn, {
        via: 'control',
        control: id,
        operand: 'on',
      }),
      turnOff: rowActionOf(input.identity, found.turnOff, {
        via: 'control',
        control: id,
        operand: 'off',
      }),
    },
  ]
}

/**
 * A fan's oscillation (planning#1407): one switch per axis the device has, each with ABSOLUTE on / off
 * commands (a row names no state to flip); a fan with no axes keeps its single flag.
 */
function oscillationParts(input: TileRowInput): readonly TileRowPartDraft[] {
  const axes = oscillationAxesOf(input.model).filter((a) => a.oscillating !== null)
  // No axis reports its switch (or the fan has none): the single flag is the only toggle there is.
  if (axes.length === 0) return toggleControl(input, 'fan.oscillating')
  return axes.map((axis): TileRowPartDraft => {
    const control = oscillationControlId(axis.axis)
    const action = (operand: 'on' | 'off'): RowAction => ({
      command: { via: 'control', control, operand },
      label: axis.label,
      icon: levelIcon(axis.icon),
      confirm: null,
      needsInput: false,
    })
    return { type: 'toggle', on: axis.oscillating, turnOn: action('on'), turnOff: action('off') }
  })
}

function unit(
  id: string,
  parts: readonly TileRowPartDraft[],
  keep = false,
): readonly TileRowUnitDraft[] {
  return parts.length === 0 ? [] : [{ id, ...(keep ? { keep: true as const } : {}), parts }]
}

const asParts = (leads: readonly Lead[]): readonly TileRowPartDraft[] =>
  leads.map((l) => ({ type: 'action' as const, ...l.action }))

function allOf(input: TileRowInput, ids: readonly TileActionId[]): readonly Lead[] {
  return ids.flatMap((id) => {
    const lead = tileAction(input, id)
    return lead === null ? [] : [lead]
  })
}

/**
 * What the state leads with: its primary, or both directions side by side with none selected when
 * the look names a pair: an unknown state (planning#1465) and a jammed lock (planning#1540). A state
 * that offers neither gives nothing.
 */
function leads(input: TileRowInput): readonly Lead[] {
  const { look } = input
  if (look === null) return []
  const ids: readonly TileActionId[] = look.pair ?? (look.primary === null ? [] : [look.primary])
  return allOf(input, ids)
}

function leadUnit(
  input: TileRowInput,
  extra: readonly Lead[] = [],
  keep = false,
): readonly TileRowUnitDraft[] {
  const own = leads(input)
  const all = [...own, ...extra.filter((e) => !own.some((o) => o.id === e.id))]
  const first = all[0]
  return first === undefined ? [] : unit(headOf(input.identity.kind, first.id), asParts(all), keep)
}

function stepperUnit(
  input: TileRowInput,
  id: TileValueActionId,
  extraParts: readonly TileRowPartDraft[] = [],
): readonly TileRowUnitDraft[] {
  const c = tileValueControl(input.model, input.identity.kind, id)
  if (c?.kind !== 'slider') return []
  const setpoint = id === 'setSetpoint'
  return unit(id, [
    {
      type: 'stepper',
      command: { via: 'run', action: id },
      value: c.value,
      min: c.min,
      max: c.max,
      step: setpoint ? c.step : BUTTON_STEP_PERCENT,
      unit: setpoint ? tileSetpointUnit(c.unit) : PERCENT,
      minus: { label: LESS, icon: 'minus' },
      plus: { label: MORE, icon: 'plus' },
    },
    ...extraParts,
  ])
}

function choiceUnit(input: TileRowInput, id: TileValueActionId): readonly TileRowUnitDraft[] {
  const c = tileValueControl(input.model, input.identity.kind, id)
  if (c?.kind !== 'picker' || c.options.length === 0) return []
  return unit(id, [
    {
      type: 'choice',
      command: { via: 'run', action: id },
      label: c.label,
      icon: levelIcon('thermometer'),
      current: c.current,
      options: c.options.map((value) => ({ value, label: c.optionLabels?.[value] ?? c.label })),
    },
  ])
}

/** Alarm: a disarmed panel offers its arm modes, an armed one offers to disarm. */
function alarmUnits(input: TileRowInput): readonly TileRowUnitDraft[] {
  if (input.state !== 'disarmed') return leadUnit(input)
  return allOf(input, ['armAway', 'armHome', 'armNight']).flatMap((l) => unit(l.id, asParts([l])))
}

function timedRunUnit(input: TileRowInput): readonly TileRowUnitDraft[] {
  const active = controlAction(input, 'timed-run.cancel')
  return unit('timedRun', active.length > 0 ? active : controlAction(input, 'timed-run.run'))
}

function unitsOf(input: TileRowInput): readonly TileRowUnitDraft[] {
  switch (input.identity.kind) {
    case 'light':
      return [...leadUnit(input), ...stepperUnit(input, 'setLevel')]
    case 'switch':
      return [...leadUnit(input), ...timedRunUnit(input)]
    case 'cover':
      return unit('open', asParts(allOf(input, ['open', 'stop', 'close'])), true)
    case 'valve':
      return leadUnit(input, allOf(input, ['open', 'close']))
    case 'lock':
      return [...leadUnit(input), ...unit('latch', controlAction(input, 'lock.open'))]
    case 'climate':
    case 'water-heater':
      return [
        ...leadUnit(input),
        ...stepperUnit(input, 'setSetpoint'),
        ...choiceUnit(input, 'setMode'),
      ]
    case 'fan':
      return [
        ...leadUnit(input),
        ...stepperUnit(input, 'setSpeed'),
        ...unit('oscillation', oscillationParts(input)),
      ]
    case 'alarm':
      return alarmUnits(input)
    case 'vacuum':
    case 'mower':
      // A robot on its way back leads with nothing, and can still be paused.
      return leadUnit(
        input,
        allOf(input, input.state === 'returning' ? ['pause', 'dock'] : ['dock']),
        true,
      )
    case 'media':
      return [
        ...stepperUnit(input, 'setLevel', toggleControl(input, 'volume.mute')),
        ...leadUnit(input),
        ...unit('skip', [
          ...controlAction(input, 'playback.previous'),
          ...controlAction(input, 'playback.next'),
        ]),
      ]
    case 'pet-feeder':
      return leadUnit(input, allOf(input, ['feed']))
    case 'action':
    case 'heater':
    case 'humidifier':
    case 'pet-fountain':
    case 'group':
    case 'siren':
    case 'appliance':
      return leadUnit(input)
    default:
      return []
  }
}

/** Where a stored choice puts a unit: the primary control first, then the secondary controls in order. */
function rank(choice: TileChoice, unitId: string): number {
  if (choice.primaryControl === unitId) return 0
  const at = choice.secondaryControls?.indexOf(unitId) ?? -1
  return at < 0 ? Number.MAX_SAFE_INTEGER : at + 1
}

/** The row actions of a tile, the operator's choice leading (`[]` = none: a sensor, an offline device). */
export function projectRowActions(input: TileRowInput): readonly TileRowUnitDraft[] {
  if (input.state === 'offline') return []
  const units = unitsOf(input)
  const choice = input.choice
  if (choice === null) return units
  return units
    .map((u, at) => ({ u, at, r: rank(choice, u.id) }))
    .sort((a, b) => a.r - b.r || a.at - b.at)
    .map((x) => x.u)
}
