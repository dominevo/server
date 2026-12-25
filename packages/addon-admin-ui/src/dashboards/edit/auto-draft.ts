/** What an automatic list starts from, and what a change of one setting does to the others. Pure. */
import {
  type AutoListSort,
  autoListSorts,
  type DeviceRule,
  type DeviceRuleOperator,
  DeviceRuleSchema,
  type DeviceRuleTest,
  type ResolvedWidget,
} from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { rowsOfHeight } from '../grid/geometry'
import type { GridSize } from '../model/layout'
import { isNumeric, type RuleKind } from '../widgets/rule-texts'

export type Config = DashboardWidget['config']

/** In the order they are offered: what people ask for first. */
export const KIND_ORDER: readonly RuleKind[] = [
  'light',
  'switch',
  'contact',
  'lock',
  'cover',
  'battery',
  'temperature',
  'humidity',
  'power',
  'energy',
  'motion',
  'occupancy',
  'leak',
  'smoke',
  'fan',
  'climate',
  'valve',
  'media-player',
  'illuminance',
  'pressure',
  'binary',
  'numeric',
]
export const OPERATORS: readonly DeviceRuleOperator[] = [
  'lt',
  'lte',
  'gt',
  'gte',
  'between',
  'outside',
]

/** What people look for in each kind; in base units. */
const USUAL_TEST: Readonly<Partial<Record<RuleKind, DeviceRuleTest>>> = {
  lock: 'inactive',
  battery: { operator: 'lt', value: 20 },
  temperature: { operator: 'gt', value: 25 },
  humidity: { operator: 'gt', value: 60 },
  power: { operator: 'gt', value: 100 },
}

export const usualTest = (kind: RuleKind): DeviceRuleTest =>
  USUAL_TEST[kind] ?? (isNumeric(kind) ? 'any' : 'active')

export const START_RULE: DeviceRule = { kind: 'light', test: 'active' }

export const START_LIST: Config = { rule: START_RULE, sort: 'room', limit: 10, empty: 'say' }

/** Another kind is asked its usual question; the rooms stay. */
export const withKind = (rule: DeviceRule, kind: RuleKind): DeviceRule => ({
  ...rule,
  kind,
  test: usualTest(kind),
})

const isRange = (operator: DeviceRuleOperator): boolean =>
  operator === 'between' || operator === 'outside'

/** A rule being written: no room picked yet, a range upside down. Its fields must stay. */
export function draftRuleOf(raw: unknown): DeviceRule | null {
  const read = DeviceRuleSchema.safeParse(raw)
  return read.success ? read.data : null
}

/** What is not finished in a rule that `readDeviceRule` does not take yet. */
export const ruleProblemKey = ({ rooms }: DeviceRule): string =>
  rooms?.ids.length === 0 ? 'dashboards.auto.edit.noRoom' : 'dashboards.auto.edit.badRange'

/** The number stays when only the comparison changes. */
export function withOperator(test: DeviceRuleTest, operator: DeviceRuleOperator): DeviceRuleTest {
  const old = typeof test === 'string' ? 0 : test.value
  const [low, high] = Array.isArray(old) ? old : [old, old]
  return { operator, value: isRange(operator) ? [low, high] : low }
}

/** An order that means nothing for the new rule gives way to the room. */
export function withRule(config: Config, rule: DeviceRule): Config {
  const sorts: readonly unknown[] = autoListSorts(rule.kind)
  return { ...config, rule, sort: sorts.includes(config['sort']) ? config['sort'] : 'room' }
}

export const sortOf = (config: Config, rule: DeviceRule): AutoListSort =>
  autoListSorts(rule.kind).find((sort) => sort === config['sort']) ?? 'room'

// ── The size it starts at ───────────────────────────────────────────────────

/** As they are drawn, in px. */
const FRAME_PX = 68
const ROW_PX = 47
const LINE_PX = 22
const MOST_ROWS = 6

/** The room of what the list has now, so it starts without an empty half. */
export function fittingSize(answer: ResolvedWidget | null, width: number): GridSize | null {
  if (answer?.kind !== 'list') return null
  const { rows, matched, unread } = answer
  const lines = (matched > rows.length ? 1 : 0) + (unread > 0 ? 1 : 0)
  // Also an empty one: tomorrow it has a row.
  const content = Math.max(1, rows.length) * ROW_PX + lines * LINE_PX
  return { w: Math.min(4, width), h: Math.min(MOST_ROWS, rowsOfHeight(FRAME_PX + content)) }
}
