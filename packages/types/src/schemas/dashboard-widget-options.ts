/**
 * What every widget of a dashboard may carry beside its own `config` (planning#765): how it looks,
 * what a tap opens, and when it is shown.
 *
 * A visibility rule HIDES a widget, it is not a permission: the document, its device ids and each
 * person's own rights stay the same, and a page that does not know the rule draws the widget.
 */
import { z } from 'zod'
import {
  type AutomationLeaf,
  type AutomationWhen,
  AutomationWhenSchema,
  forEachLeaf,
  leafDeviceIdField,
  MAX_WHEN_DEPTH,
  MAX_WHEN_LEAVES,
  validateWhenTree,
} from '../automation/when.js'
import { isQuantityValue } from '../units/quantity-input.js'
import { DashboardBreakpointSchema } from './dashboard-breakpoint.js'
import type { KeepsUnknown } from './keeps-unknown.js'

export const DASHBOARD_WIDGET_BOUNDS = {
  /** Characters. */
  iconLength: 64,
  styleLength: 32,
  people: 100,
  userIdLength: 128,
  /** How many conditions one `judgeConditions` takes: one for each widget of a dashboard. */
  conditions: 300,
} as const

// ── Look and tap ────────────────────────────────────────────────────────────

/** The colours an icon may take at rest. The ones that mean trouble are not a choice. */
export const DashboardAccentSchema = z.enum(['primary', 'info', 'success', 'heat'])
export type DashboardAccent = z.infer<typeof DashboardAccentSchema>

/**
 * How a widget shows its device. The document stores plain text and not one of these: a page of an
 * older version reads a style it does not know as none, and keeps it.
 */
export const DASHBOARD_WIDGET_STYLES = [
  'simple',
  'control',
  'chart',
  'image',
  'full',
  /** The keys of a player that has a remote; for any other device it reads as no style. */
  'remote',
] as const
export type DashboardWidgetStyle = (typeof DASHBOARD_WIDGET_STYLES)[number]

const LookShape = z.object({
  /** The name is not drawn, only read out. The name itself stays in `config.title`. */
  title: z.literal('hidden').optional(),
  icon: z.string().optional(),
  /** At rest only: on, alarm and fault keep their own colour. */
  accent: DashboardAccentSchema.optional(),
  /** One of `DASHBOARD_WIDGET_STYLES`, read by `widgetStyleOf`. Absent = drawn as before styles. */
  style: z.string().optional(),
})
export const DashboardWidgetLookSchema: KeepsUnknown<typeof LookShape> = LookShape.loose()
export type DashboardWidgetLook = z.infer<typeof DashboardWidgetLookSchema>

/** The style of a widget, or `null` for none and for one this version does not know. */
export const widgetStyleOf = (look: DashboardWidgetLook | undefined): DashboardWidgetStyle | null =>
  DASHBOARD_WIDGET_STYLES.find((style) => style === look?.style) ?? null

const TapShape = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  /** The card of the widget's first device. */
  z.object({ kind: z.literal('device') }),
  /** A page of the same dashboard. */
  z.object({ kind: z.literal('page'), pageId: z.string() }),
])
export const DashboardWidgetTapSchema: KeepsUnknown<typeof TapShape> = z.discriminatedUnion(
  'kind',
  [TapShape.options[0].loose(), TapShape.options[1].loose(), TapShape.options[2].loose()],
)
export type DashboardWidgetTap = z.infer<typeof DashboardWidgetTapSchema>

// ── Condition ───────────────────────────────────────────────────────────────

/** The conditions a widget may have: how things are now, read from a device or from the clock. */
export const WIDGET_CONDITION_KINDS = [
  'device-is',
  'device-fault-is',
  'stationary-present',
  'time-is',
] as const satisfies readonly AutomationLeaf['kind'][]

const ALLOWED_KINDS: ReadonlySet<string> = new Set(WIDGET_CONDITION_KINDS)

function leafProblem(leaf: AutomationLeaf): string | null {
  // An expression names its devices by another key, which the check of who may name them would miss.
  if (!ALLOWED_KINDS.has(leaf.kind)) return `"${leaf.kind}" cannot be used for a widget`
  if (leaf.kind !== 'device-is') return null
  if (leaf.for !== undefined) return 'a widget cannot wait for how long a value has held'
  if (isQuantityValue(leaf.value)) return 'a value still carries the unit it was typed in'
  return null
}

function below(node: unknown): readonly unknown[] {
  if (typeof node !== 'object' || node === null) return []
  const children: unknown = Reflect.get(node, 'children')
  return [...(Array.isArray(children) ? children : []), ...('child' in node ? [node.child] : [])]
}

/** Every container of a legal tree holds a leaf, so it has no more nodes than this. */
const MOST_NODES = MAX_WHEN_LEAVES * MAX_WHEN_DEPTH

/** Looked at level by level before a parser descends into it: what arrives can be nested without end. */
function oversizeProblem(when: unknown): string | null {
  let level: readonly unknown[] = [when]
  let nodes = 0
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth === MAX_WHEN_DEPTH) return `the rules nest over ${MAX_WHEN_DEPTH} levels deep`
    nodes += level.length
    if (nodes > MOST_NODES) return `the rules use over ${MAX_WHEN_LEAVES} rows`
    level = level.flatMap(below)
  }
  return null
}

export type WidgetConditionRead =
  | { readonly ok: true; readonly when: AutomationWhen }
  | { readonly ok: false; readonly problem: string }

/** The condition in a value nobody has looked at yet, or what is wrong with it. */
export function readWidgetCondition(value: unknown): WidgetConditionRead {
  const oversize = oversizeProblem(value)
  if (oversize !== null) return { ok: false, problem: oversize }
  const parsed = AutomationWhenSchema.safeParse(value)
  if (!parsed.success) {
    return { ok: false, problem: parsed.error.issues[0]?.message ?? 'this is not a condition' }
  }
  const when = parsed.data
  let problem: string | null = null
  forEachLeaf(when, (leaf) => {
    problem ??= leafProblem(leaf)
  })
  problem ??= validateWhenTree(when)
  return problem === null ? { ok: true, when } : { ok: false, problem }
}

/** What is wrong with a condition of a widget, or `null`. */
export function widgetConditionProblem(value: unknown): string | null {
  const read = readWidgetCondition(value)
  return read.ok ? null : read.problem
}

/** The devices one condition reads. Only for a condition without a problem. */
export function conditionDevices(when: AutomationWhen): ReadonlySet<number> {
  const devices = new Set<number>()
  forEachLeaf(when, (leaf) => {
    if (leafDeviceIdField(leaf.kind) === 'deviceId' && 'deviceId' in leaf) {
      if (leaf.deviceId !== undefined) devices.add(leaf.deviceId)
    }
  })
  return devices
}

/** A field of a device that somebody wrote down. */
export interface NamedReading {
  readonly deviceId: number
  readonly cap: string
  readonly path: string
}

/** The fields one condition names. Every other leaf reads what the code chose. */
export function conditionReadings(when: AutomationWhen): readonly NamedReading[] {
  const readings: NamedReading[] = []
  forEachLeaf(when, (leaf) => {
    if (leaf.kind !== 'device-is') return
    readings.push({ deviceId: leaf.deviceId, cap: leaf.cap, path: leaf.fieldPath })
  })
  return readings
}

// ── Visibility ──────────────────────────────────────────────────────────────

const PeopleShape = z.object({
  mode: z.enum(['only', 'except']),
  userIds: z.array(z.string()),
})
const PeopleSchema: KeepsUnknown<typeof PeopleShape> = PeopleShape.loose()
export type DashboardWidgetPeople = z.infer<typeof PeopleSchema>

const VisibilityShape = z.object({
  /** Absent = every screen. */
  screens: z.array(DashboardBreakpointSchema).optional(),
  /** Absent = everybody. */
  people: PeopleSchema.optional(),
  /**
   * Judged by the hub on what the person who looks reaches; not known = shown. Typed here, checked
   * by `widgetConditionProblem`, and kept as it came: the schema of a condition drops unknown keys.
   */
  when: z.custom<AutomationWhen>().optional(),
})
export const DashboardWidgetVisibilitySchema: KeepsUnknown<typeof VisibilityShape> =
  VisibilityShape.loose()
export type DashboardWidgetVisibility = z.infer<typeof DashboardWidgetVisibilitySchema>

function peopleProblems({ mode, userIds }: DashboardWidgetPeople): readonly string[] {
  const { people, userIdLength } = DASHBOARD_WIDGET_BOUNDS
  if (userIds.length > people) return [`names over ${people} people`]
  if (mode === 'only' && userIds.length === 0) return ['is shown to nobody']
  return userIds.some((id) => id === '' || id.length > userIdLength)
    ? ['names somebody who is not a user']
    : []
}

function visibilityProblems(visible: DashboardWidgetVisibility): readonly string[] {
  const condition = visible.when === undefined ? null : widgetConditionProblem(visible.when)
  return [
    ...(visible.screens?.length === 0 ? ['is shown on no screen'] : []),
    ...(visible.people === undefined ? [] : peopleProblems(visible.people)),
    ...(condition === null ? [] : [`has a condition that cannot be kept: ${condition}`]),
  ]
}

/** What is wrong with the options of one widget, each to follow its name. */
export function widgetOptionProblems(options: {
  readonly look?: DashboardWidgetLook | undefined
  readonly visible?: DashboardWidgetVisibility | undefined
}): readonly string[] {
  const { iconLength, styleLength } = DASHBOARD_WIDGET_BOUNDS
  return [
    ...((options.look?.icon ?? '').length > iconLength
      ? [`has an icon over ${iconLength} characters`]
      : []),
    ...((options.look?.style ?? '').length > styleLength
      ? [`has a style over ${styleLength} characters`]
      : []),
    ...(options.visible === undefined ? [] : visibilityProblems(options.visible)),
  ]
}
