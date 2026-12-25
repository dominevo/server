/**
 * The two widgets the hub works out (planning#765): `auto-list`, the devices a rule picks now, and
 * `computed-value`, one value out of several devices. What they work out sits in the widget's
 * `config`, so a page or a hub that does not know them keeps it as it came.
 *
 * Neither gives access: a rule names no device, and only `devices` opens one (D1241).
 */
import { z } from 'zod'
import { readComputedValue } from '../device-rule/computed-value.js'
import { type DeviceRule, readDeviceRule } from '../device-rule/device-rule.js'
import { groupTemplate } from '../composition/helpers/catalog.js'
import { canonicalJson } from '../migrations/migration.js'
import type { NamedReading } from './dashboard-widget-options.js'

export const AUTO_LIST_BOUNDS = { limit: 50 } as const

export const AutoListSortSchema = z.enum(['room', 'name', 'changed', 'value'])
export type AutoListSort = z.infer<typeof AutoListSortSchema>

const AutoListShape = z.object({
  rule: z.unknown(),
  sort: AutoListSortSchema,
  /** How many rows are drawn; the list says how many more there are. */
  limit: z.number().int().min(1).max(AUTO_LIST_BOUNDS.limit),
  /** `hide` holds only while everything answered: what is not read is never "nothing". */
  empty: z.enum(['say', 'hide']),
})

export interface AutoListSpec extends Omit<z.infer<typeof AutoListShape>, 'rule'> {
  readonly rule: DeviceRule
}

export type AutoListRead =
  | { readonly ok: true; readonly spec: AutoListSpec }
  | { readonly ok: false; readonly problem: string }

/** The orders that mean something for a kind of device. */
export function autoListSorts(kind: DeviceRule['kind']): readonly AutoListSort[] {
  const numeric = groupTemplate(kind)?.family === 'numeric'
  if (kind === 'numeric') return ['room', 'name']
  // A number moves all the time: when it last did is kept only for what is on or off.
  if (numeric) return ['room', 'name', 'value']
  return kind === 'climate' ? ['room', 'name'] : ['room', 'name', 'changed']
}

/** The list in a config nobody has looked at yet, or what is wrong with it. */
export function readAutoList(config: unknown): AutoListRead {
  const parsed = AutoListShape.safeParse(config)
  if (!parsed.success) {
    const at = parsed.error.issues[0]?.path.map(String).join('.') ?? ''
    return { ok: false, problem: `the list has a setting that does not fit (${at})` }
  }
  const read = readDeviceRule(parsed.data.rule)
  if (!read.ok) return read
  const { sort } = parsed.data
  if (!autoListSorts(read.rule.kind).includes(sort)) {
    return { ok: false, problem: `a list of "${read.rule.kind}" cannot be sorted by "${sort}"` }
  }
  return { ok: true, spec: { ...parsed.data, rule: read.rule } }
}

// ── In a document ───────────────────────────────────────────────────────────

interface WidgetLike {
  readonly source: string
  readonly widgetId: string
  readonly config: Readonly<Record<string, unknown>>
}

export type AutoWidgetId = 'auto-list' | 'computed-value'

/** Which of the two a widget is, or `null`. */
export function autoWidgetOf({ source, widgetId }: WidgetLike): AutoWidgetId | null {
  if (source !== 'core') return null
  return widgetId === 'auto-list' || widgetId === 'computed-value' ? widgetId : null
}

export function autoWidgetProblem(widget: WidgetLike): string | null {
  const kind = autoWidgetOf(widget)
  if (kind === null) return null
  const read = kind === 'auto-list' ? readAutoList(widget.config) : readComputedValue(widget.config)
  return read.ok ? null : `cannot be worked out: ${read.problem}`
}

/** What only an administrator writes. How the answer is drawn (order, colours) is not in it. */
const MADE_OF: Readonly<Record<AutoWidgetId, readonly string[]>> = {
  'auto-list': ['rule'],
  'computed-value': ['op', 'inputs', 'expr', 'rule'],
}

/** What the widget works out as one string, or `null` for any other widget. Raw: keys this version
 *  does not know count as a change too. */
export function autoWidgetKey(widget: WidgetLike): string | null {
  const kind = autoWidgetOf(widget)
  if (kind === null) return null
  const parts = MADE_OF[kind].map((key) => [key, widget.config[key] ?? null] as const)
  return canonicalJson([kind, parts])
}

const ReadingSchema = z.object({ deviceId: z.number(), cap: z.string(), path: z.string() })

/** The fields a computed value names, also when this version does not know what is made of them. */
export function autoWidgetReadings(widget: WidgetLike): readonly NamedReading[] {
  const inputs = widget.config['inputs']
  if (autoWidgetOf(widget) !== 'computed-value' || !Array.isArray(inputs)) return []
  return inputs.flatMap((input: unknown) => ReadingSchema.safeParse(input).data ?? [])
}
