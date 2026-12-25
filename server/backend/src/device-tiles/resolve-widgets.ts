/**
 * `deviceTiles.resolveWidgets` (planning#765): what the automatic lists and computed values of a
 * page show now, for the person who asks.
 *
 * The house is read once for everybody (`fleet-snapshot`), then every answer is made of the devices
 * THIS person sees: the counts, the order, the cut and `watch` come after that filter, so no number
 * tells of a device they do not see. In a value, which names its devices, one they do not see is a
 * reading that is missing.
 */
import {
  type AutoListSpec,
  baseUnitOf,
  canConvertUnit,
  computeCount,
  type ComputedInput,
  computedInputValue,
  type ComputedInputRead,
  type ComputedOfInputs,
  type ComputedValueSpec,
  computeValue,
  convertUnit,
  type DeviceRule,
  groupTemplate,
  type IScopedLogger,
  membersSeenBy,
  readAutoList,
  readComputedValue,
  readDeviceRule,
  type ReadingDisplay,
  type ReadingQuantity,
  type ResolvedWidget,
  type ResolveWidgetItem,
  resolveReadingDisplay,
  type RoleDisplayDefault,
  type RuleMember,
  toneOf,
} from '@dominevo/types'
import {
  type DeviceManagerPort,
  errorText,
  type ShownDeviceInfo,
} from '../camera-controls/linked-set.js'
import type { FleetSnapshot } from './fleet-snapshot.js'

export interface ResolveWidgetsDeps {
  readonly fleet: FleetSnapshot
  readonly deviceManager: DeviceManagerPort
  readonly sees: (deviceId: number) => boolean
  readonly now: () => number
  readonly logger: IScopedLogger
}

export interface ResolvedPage {
  readonly widgets: readonly ResolvedWidget[]
  readonly watch: readonly number[]
}

interface Answer {
  readonly widget: ResolvedWidget
  readonly watch: readonly number[]
}

// ── Lists ───────────────────────────────────────────────────────────────────

const byText = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

/** What is not known comes last, whatever the direction. */
const byNumber =
  (direction: 1 | -1) =>
  (a: number | null, b: number | null): number => {
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
    return (a - b) * direction
  }

/** "Over 1000 W" is read from the most; every other limit from the least. */
const isFloor = ({ test }: DeviceRule): boolean =>
  typeof test === 'object' && (test.operator === 'gt' || test.operator === 'gte')

function sorted(
  { rule, sort }: AutoListSpec,
  matches: readonly RuleMember[],
  fleet: FleetSnapshot,
): readonly RuleMember[] {
  const nameOf = ({ id }: RuleMember): string => fleet.devices.get(id)?.name ?? ''
  const roomOf = ({ id }: RuleMember): string | null => fleet.roomOf(id)
  const byName = (a: RuleMember, b: RuleMember): number =>
    byText(nameOf(a), nameOf(b)) || a.id - b.id
  const byRoom = (a: RuleMember, b: RuleMember): number => {
    const [left, right] = [roomOf(a), roomOf(b)]
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1
    return byText(left, right)
  }
  const first: Readonly<Record<typeof sort, (a: RuleMember, b: RuleMember) => number>> = {
    name: byName,
    room: byRoom,
    changed: (a, b) => byNumber(-1)(a.changedAt, b.changedAt),
    value: (a, b) => byNumber(isFloor(rule) ? -1 : 1)(a.value, b.value),
  }
  return matches.toSorted((a, b) => first[sort](a, b) || byName(a, b))
}

function countsOf(members: readonly RuleMember[]) {
  const matches = members.filter(({ outcome }) => outcome === 'match')
  const unread = members.filter(({ outcome }) => outcome === 'unread').length
  return { matches, matched: matches.length, checked: members.length, unread }
}

const idsOf = (members: readonly RuleMember[]): readonly number[] => members.map(({ id }) => id)

type RoleDefaults = Readonly<Record<string, RoleDisplayDefault>>

/** How the numbers of a rule are shown: one unit for the whole list, the one of the household. */
function listDisplay(rule: DeviceRule, roles: RoleDefaults): ReadingDisplay | null {
  const template = groupTemplate(rule.kind)
  // A generic sensor has the quantity of its device: its own tile says it.
  if (template?.family !== 'numeric' || rule.kind === 'numeric') return null
  const { quantity, role } = template
  return resolveReadingDisplay({
    quantity,
    roleDefault: role === undefined ? undefined : roles[role],
  })
}

const inUnit = (value: number, from: string | undefined, to: string): number =>
  from !== undefined && from !== to && canConvertUnit(from, to)
    ? convertUnit(value, from, to)
    : value

function resolveList(
  widgetId: string,
  spec: AutoListSpec,
  deps: ResolveWidgetsDeps,
  roles: RoleDefaults,
): Answer {
  const members = membersSeenBy(deps.fleet.judged(spec.rule), deps.sees)
  const { matches, matched, checked, unread } = countsOf(members)
  const display = listDisplay(spec.rule, roles)
  const baseUnit = groupTemplate(spec.rule.kind)?.baseUnit
  const rows = sorted(spec, matches, deps.fleet)
    .slice(0, spec.limit)
    .map(({ id, value }) => ({
      deviceId: id,
      room: deps.fleet.roomOf(id),
      value: value === null || display === null ? null : inUnit(value, baseUnit, display.unit),
    }))
  return {
    widget: {
      kind: 'list',
      widgetId,
      rows,
      unit: display?.unit ?? '',
      decimals: display?.precision ?? null,
      matched,
      checked,
      unread,
    },
    watch: idsOf(members),
  }
}

// ── Values ──────────────────────────────────────────────────────────────────

type ValueAnswer = Extract<ResolvedWidget, { kind: 'value' }>

function resolveCount(
  widgetId: string,
  spec: Extract<ComputedValueSpec, { op: 'count' }>,
  rule: DeviceRule,
  deps: ResolveWidgetsDeps,
): Answer {
  const members = membersSeenBy(deps.fleet.judged(rule), deps.sees)
  const result = computeCount(countsOf(members))
  const tone = toneOf(result.value, spec.thresholds)
  return {
    widget: { kind: 'value', widgetId, ...result, unit: '', baseUnit: '', decimals: 0, tone },
    watch: idsOf(members),
  }
}

/** One reading: the number in its base unit, and how the household shows it. */
interface InputRead extends ComputedInputRead {
  readonly quantity: ReadingQuantity | undefined
  readonly display: ReadingDisplay | null
}

const NOT_READ: InputRead = { value: null, quantity: undefined, display: null }

/** What a device says about its readings. */
interface DeviceFacts {
  readonly fields: ReadonlyMap<string, ReadingQuantity | undefined>
  readonly info: ShownDeviceInfo | null
}

type FactsOf = (deviceId: number) => Promise<DeviceFacts | null>

function factsReader({ deviceManager, logger }: ResolveWidgetsDeps): FactsOf {
  const held = new Map<number, Promise<DeviceFacts | null>>()
  const read = async (deviceId: number): Promise<DeviceFacts | null> => {
    try {
      const [wireable, info] = await Promise.all([
        deviceManager.getWireableFields({ deviceId }),
        deviceManager.getDevice({ deviceId }),
      ])
      const fields = wireable.caps.flatMap(({ cap, fields: own }) =>
        own
          .filter(({ item }) => item !== true)
          .map(({ path, quantity }) => [`${cap}|${path}`, quantity] as const),
      )
      return { fields: new Map(fields), info }
    } catch (err) {
      logger.warn('a device of a computed value could not be read — the reading is missing', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
      return null
    }
  }
  return (deviceId) => {
    const facts = held.get(deviceId) ?? read(deviceId)
    held.set(deviceId, facts)
    return facts
  }
}

async function readInput(
  { deviceId, cap, path }: ComputedInput,
  deps: ResolveWidgetsDeps,
  factsOf: FactsOf,
  roles: RoleDefaults,
): Promise<InputRead> {
  const { fleet, sees } = deps
  if (!sees(deviceId) || !fleet.bound(deviceId).has(cap)) return NOT_READ
  const facts = await factsOf(deviceId)
  // Only a field the device offers as a reading: a state can hold things that are nobody's to read.
  if (facts === null || !facts.fields.has(`${cap}|${path}`)) return NOT_READ
  const { info } = facts
  const display = resolveReadingDisplay({
    display: info?.display,
    capName: cap,
    roleDefault: info?.role == null ? undefined : roles[info.role],
    quantity: facts.fields.get(`${cap}|${path}`),
    deviceQuantity: info?.sourceInfo?.quantity,
  })
  const value = computedInputValue(fleet.slice(deviceId, cap), path)
  return { value, quantity: display.quantity, display }
}

/** The unit every member is shown in; when they differ, the one of the household. */
function sharedUnit(reads: readonly InputRead[]): string {
  const known = reads.flatMap(({ display }) => (display === null ? [] : [display]))
  const units = new Set(known.map(({ unit }) => unit))
  const [first] = known
  if (first === undefined) return ''
  return units.size === 1 ? first.unit : resolveReadingDisplay({ quantity: first.quantity }).unit
}

const converted =
  (from: string | undefined, to: string) =>
  (read: InputRead): ComputedInputRead =>
    typeof read.value === 'number' ? { value: inUnit(read.value, from, to) } : read

function shownValue(
  spec: ComputedOfInputs,
  reads: readonly InputRead[],
  now: number,
): Omit<ValueAnswer, 'kind' | 'widgetId'> {
  // The thresholds are kept in the base unit, whatever the household reads it in.
  const base = computeValue(spec, reads, now)
  const tone = toneOf(base.value, spec.thresholds)
  if (spec.op === 'formula') {
    const unit = spec.unit ?? ''
    return { ...base, unit, baseUnit: unit, decimals: spec.decimals ?? null, tone }
  }
  const quantities = new Set(reads.filter((r) => r.display !== null).map((r) => r.quantity))
  if (quantities.size > 1) {
    const none = { unit: '', baseUnit: '', decimals: null, tone: 'normal' as const }
    return { ...base, value: null, reason: 'mixed', ...none }
  }
  const [quantity] = quantities
  const baseUnit = (quantity && baseUnitOf(quantity)) ?? ''
  const usual = sharedUnit(reads)
  const unit = spec.unit !== undefined && canConvertUnit(baseUnit, spec.unit) ? spec.unit : usual
  // Each member first, then the result: a difference of temperatures has no offset of its own.
  const shown = reads.map(converted(baseUnit, unit))
  const precisions = reads.flatMap(({ display }) => display?.precision ?? [])
  // The household's decimals are for the household's unit: 1840 W is not 2 kW.
  const auto = precisions.length === 0 || unit !== usual ? null : Math.max(...precisions)
  return {
    ...computeValue(spec, shown, now),
    unit,
    baseUnit,
    decimals: spec.decimals ?? auto,
    tone,
  }
}

async function resolveInputs(
  widgetId: string,
  spec: ComputedOfInputs,
  deps: ResolveWidgetsDeps,
  factsOf: FactsOf,
  roles: RoleDefaults,
): Promise<Answer> {
  const reads = await Promise.all(spec.inputs.map((one) => readInput(one, deps, factsOf, roles)))
  const watch = spec.inputs.map(({ deviceId }) => deviceId).filter(deps.sees)
  return { widget: { kind: 'value', widgetId, ...shownValue(spec, reads, deps.now()) }, watch }
}

// ── A page ──────────────────────────────────────────────────────────────────

const invalid = (widgetId: string, message: string): Answer => ({
  widget: { kind: 'invalid', widgetId, message },
  watch: [],
})

async function roleDefaultsOf(deps: ResolveWidgetsDeps): Promise<RoleDefaults> {
  try {
    return (await deps.deviceManager.getRoleDisplayDefaults({})).defaults
  } catch (err) {
    deps.logger.warn('role display defaults unreadable — computed values use the metric default', {
      meta: { error: errorText(err) },
    })
    return {}
  }
}

export async function resolveWidgets(
  given: ResolveWidgetsDeps,
  items: readonly ResolveWidgetItem[],
): Promise<ResolvedPage> {
  const seen = new Map<number, boolean>()
  const sees = (deviceId: number): boolean => {
    // A device that is not listed any more is nobody's to see.
    const answer = seen.get(deviceId) ?? (given.fleet.devices.has(deviceId) && given.sees(deviceId))
    seen.set(deviceId, answer)
    return answer
  }
  const deps = { ...given, sees }
  const factsOf = factsReader(deps)
  let roles: Promise<RoleDefaults> | null = null
  const answers = await Promise.all(
    items.map(async ({ widgetId, widget, config }): Promise<Answer> => {
      roles ??= roleDefaultsOf(deps)
      if (widget === 'auto-list') {
        const list = readAutoList(config)
        return list.ok
          ? resolveList(widgetId, list.spec, deps, await roles)
          : invalid(widgetId, list.problem)
      }
      const read = readComputedValue(config)
      if (!read.ok) return invalid(widgetId, read.problem)
      const { spec } = read
      if (spec.op === 'count') {
        const rule = readDeviceRule(spec.rule)
        return rule.ok
          ? resolveCount(widgetId, spec, rule.rule, deps)
          : invalid(widgetId, rule.problem)
      }
      return resolveInputs(widgetId, spec, deps, factsOf, await roles)
    }),
  )
  return {
    widgets: answers.map(({ widget }) => widget),
    watch: [...new Set(answers.flatMap(({ watch }) => watch))].toSorted((a, b) => a - b),
  }
}
