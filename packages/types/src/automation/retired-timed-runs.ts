/**
 * The two "Run for…" actions became one: "Turn on", with its "Turn off" option (D1315).
 *
 * This file is the ONLY place that still knows `timedRun.runForMinutes` and
 * `timedRun.runForSeconds`. It rewrites a stored body - a recipe, a list of steps, a template - in
 * the current shape. Pure over plain JSON, because a body that names a retired id no longer parses
 * through its schema. Everything it does not recognise comes back as it was, field by field, and a
 * second pass over its own output changes nothing.
 *
 * A pet fountain's run turned its pump on; `convertFountainRuns` gives those steps their own
 * action, once the device registry can say which devices are fountains.
 */
import { LINKED_TRIGGER_TEMPLATE_ID } from '../template/linked-trigger-id.js'
import { NumericVarRefSchema, type WaitUnit, waitUnitSeconds } from './numeric-input.js'
import { ON_FOR_MAX_SECONDS } from './on-for.js'

const RETIRED_RUNS: Readonly<Record<string, WaitUnit>> = {
  'timedRun.runForMinutes': 'minutes',
  'timedRun.runForSeconds': 'seconds',
}
const TURN_ON = 'switch.on'
const PUMP_ON = 'petFountain.pumpOn'

export interface RetiredRunsConversion {
  /** The body in the current shape; the SAME value when nothing changed. */
  readonly value: unknown
  /** How many steps, links and template actions moved. */
  readonly converted: number
  /** How many named a retired action whose time cannot be carried over; they are left as they were. */
  readonly left: number
}

/** True when a stored text may name a retired action: the cheap question asked before parsing. */
export function namesRetiredRun(text: string): boolean {
  return Object.keys(RETIRED_RUNS).some((id) => text.includes(id))
}

/** What a save that still names a retired action is told: only a page from before D1315 writes one. */
export const RETIRED_RUN_REFUSAL =
  '"Run for" is now "Turn on" with a "Turn off" time: pick "Turn on" (if it is not there, reload the page or update the app)'

/** {@link RETIRED_RUN_REFUSAL} for a retired id, null for any other. */
export function retiredRunRefusal(actionId: string): string | null {
  return retiredUnitOf(actionId) === undefined ? null : RETIRED_RUN_REFUSAL
}

/** What a run is recorded and announced as today: a person's, or an automation's "Turn on". */
const RUN_COMMAND_IDS = ['timedRun.runFor', 'timedRun.turnOnFor'] as const

/**
 * The command ids a filter that names a retired action means now: either way of asking for a run,
 * once each. The SAME list when it names none.
 */
export function currentRunCommandIds(actionIds: readonly string[]): readonly string[] {
  if (!actionIds.some((id) => retiredUnitOf(id) !== undefined)) return actionIds
  return [
    ...new Set(
      actionIds.flatMap((id) => (retiredUnitOf(id) === undefined ? [id] : RUN_COMMAND_IDS)),
    ),
  ]
}

type Json = Readonly<Record<string, unknown>>
type OnForValue = {
  readonly seconds?: number | { readonly $var: string }
  readonly unit?: WaitUnit
}

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function without(record: Json, ...keys: readonly string[]): Json {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)))
}

const retiredUnitOf = (actionId: unknown): WaitUnit | undefined =>
  typeof actionId === 'string' && Object.hasOwn(RETIRED_RUNS, actionId)
    ? RETIRED_RUNS[actionId]
    : undefined

/** The asked time as "turn off after": whole seconds, or the same variable in its unit. */
function onForOf(duration: unknown, unit: WaitUnit): OnForValue | null {
  const variable = NumericVarRefSchema.safeParse(duration)
  if (variable.success) return { seconds: variable.data, unit }
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return null
  const seconds = Math.max(1, Math.round(duration * waitUnitSeconds(unit)))
  return seconds > ON_FOR_MAX_SECONDS ? null : { seconds }
}

/** The action without the duration arg; an arg this conversion does not know stays. */
function turnOnOf(action: Json): Json {
  const args = isRecord(action['args']) ? without(action['args'], 'duration', 'unit') : {}
  const units = isRecord(action['argUnits']) ? without(action['argUnits'], 'duration') : {}
  return {
    ...without(action, 'args', 'argUnits'),
    actionId: TURN_ON,
    ...(Object.keys(args).length === 0 ? {} : { args }),
    ...(Object.keys(units).length === 0 ? {} : { argUnits: units }),
  }
}

const durationOf = (action: Json): unknown =>
  isRecord(action['args']) ? action['args']['duration'] : undefined

class Pass {
  converted = 0
  left = 0

  walk(value: unknown): unknown {
    if (Array.isArray(value)) {
      const next = value.map((item: unknown) => this.walk(item))
      return next.some((item, i) => item !== value[i]) ? next : value
    }
    if (!isRecord(value)) return value
    const link = this.link(value)
    const bound = this.boundTemplate(link)
    return this.action(this.fields(bound))
  }

  private fields(record: Json): Json {
    const entries = Object.entries(record).map(([key, v]) => [key, this.walk(v)] as const)
    return entries.some(([key, v]) => v !== record[key]) ? Object.fromEntries(entries) : record
  }

  /** A step, a branch or a template's action value that names a retired id. */
  private action(record: Json): Json {
    const unit = retiredUnitOf(record['actionId'])
    if (unit === undefined) return record
    const onFor = onForOf(durationOf(record), unit)
    if (onFor === null) {
      this.left += 1
      return record
    }
    this.converted += 1
    return { ...turnOnOf(record), onFor }
  }

  /** A linked trigger keeps its time in its own input, in seconds. */
  private link(record: Json): Json {
    const values = record['values']
    if (record['templateId'] !== LINKED_TRIGGER_TEMPLATE_ID || !isRecord(values)) return record
    const action = values['action']
    const unit = isRecord(action) ? retiredUnitOf(action['actionId']) : undefined
    if (!isRecord(action) || unit === undefined) return record
    const seconds = onForOf(durationOf(action), unit)?.seconds
    // not a time a link can hold: the walk below counts it as left
    if (typeof seconds !== 'number') return record
    this.converted += 1
    return { ...record, values: { ...values, action: turnOnOf(action), onFor: seconds } }
  }

  /**
   * A template whose step takes its duration from an input: the binding follows the duration to
   * its new place, in the unit the input is asked in. `body` is a template's, `item` a group row's.
   */
  private boundTemplate(record: Json): Json {
    const at = isRecord(record['body']) ? 'body' : isRecord(record['item']) ? 'item' : null
    const bindings = record['bindings']
    if (at === null || !Array.isArray(bindings)) return record
    let root: unknown = record[at]
    const moved = bindings.map((binding: unknown) => {
      const path = isRecord(binding) ? binding['path'] : undefined
      if (!isRecord(binding) || !Array.isArray(path)) return binding
      if (path.at(-2) !== 'args' || path.at(-1) !== 'duration') return binding
      const stepPath: readonly unknown[] = path.slice(0, -2)
      const step = valueAt(root, stepPath)
      const unit = isRecord(step) ? retiredUnitOf(step['actionId']) : undefined
      if (!isRecord(step) || unit === undefined) return binding
      this.converted += 1
      root = replacedAt(root, stepPath, { ...turnOnOf(step), onFor: { unit } })
      return { ...binding, path: [...stepPath, 'onFor', 'seconds'] }
    })
    return root === record[at] ? record : { ...record, [at]: root, bindings: moved }
  }
}

function valueAt(root: unknown, path: readonly unknown[]): unknown {
  return path.reduce<unknown>((node, key) => {
    if (typeof key === 'number') return Array.isArray(node) ? node[key] : undefined
    return isRecord(node) && typeof key === 'string' ? node[key] : undefined
  }, root)
}

function replacedAt(root: unknown, path: readonly unknown[], next: unknown): unknown {
  const [head, ...rest] = path
  if (head === undefined) return next
  if (Array.isArray(root)) {
    return root.map((item: unknown, i) => (i === head ? replacedAt(item, rest, next) : item))
  }
  if (!isRecord(root) || typeof head !== 'string') return root
  return { ...root, [head]: replacedAt(root[head], rest, next) }
}

/** `value` with every "Run for…" action as "Turn on" with its time. */
export function convertRetiredRuns(value: unknown): RetiredRunsConversion {
  const pass = new Pass()
  const next = pass.walk(value)
  return { value: next, converted: pass.converted, left: pass.left }
}

/**
 * `value` with every "Turn on, off after a time" aimed ONLY at pet fountains as "Pump on, off
 * after a time": a fountain has no switch, so the plain "Turn on" is not one of its actions.
 */
export function convertFountainRuns(
  value: unknown,
  isFountain: (deviceId: number) => boolean,
): RetiredRunsConversion {
  let converted = 0
  const allFountains = (ids: unknown): boolean =>
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.every((id: unknown) => typeof id === 'number' && isFountain(id))
  const one = (record: Json): Json => {
    const values = record['values']
    if (record['templateId'] === LINKED_TRIGGER_TEMPLATE_ID && isRecord(values)) {
      const action = values['action']
      if (
        !isRecord(action) ||
        action['actionId'] !== TURN_ON ||
        values['onFor'] === undefined ||
        !allFountains([values['target']])
      )
        return record
      converted += 1
      return { ...record, values: { ...values, action: { ...action, actionId: PUMP_ON } } }
    }
    const target = record['target']
    if (record['actionId'] !== TURN_ON || record['onFor'] === undefined || !isRecord(target))
      return record
    const fountains =
      (target['kind'] === 'devices' && allFountains(target['ids'])) ||
      (target['kind'] === 'domain' && target['deviceType'] === 'pet-fountain')
    if (!fountains) return record
    converted += 1
    return { ...record, actionId: PUMP_ON }
  }
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      const next = node.map(walk)
      return next.some((item, i) => item !== node[i]) ? next : node
    }
    if (!isRecord(node)) return node
    const moved = one(node)
    const entries = Object.entries(moved).map(([key, v]) => [key, walk(v)] as const)
    return entries.some(([key, v]) => v !== moved[key]) ? Object.fromEntries(entries) : moved
  }
  return { value: walk(value), converted, left: 0 }
}
