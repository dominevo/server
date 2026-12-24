/**
 * The dashboard document (planning#765): what a person builds, what the hub stores, and which
 * devices it reaches. Pure zod, no I/O: the web app and the hub judge a document with the same rule.
 */
import { z } from 'zod'

export const DashboardBreakpointSchema = z.enum(['phone', 'tablet', 'desktop'])
export type DashboardBreakpoint = z.infer<typeof DashboardBreakpointSchema>

export const DASHBOARD_COLUMNS: Readonly<Record<DashboardBreakpoint, number>> = {
  phone: 4,
  tablet: 8,
  desktop: 12,
}

export const DASHBOARD_BOUNDS = {
  pages: 20,
  sectionsPerPage: 40,
  /** Over every page of the dashboard. */
  widgets: 300,
  devicesPerWidget: 32,
  /** UTF-8 bytes of the serialized content. */
  bytes: 256 * 1024,
} as const

/** Client-made, unique in the whole document: pages, sections and widgets share one namespace. */
export const DashboardIdSchema = z.string().regex(/^[a-z0-9]{8,24}$/, {
  error: (issue) => `"${String(issue.input)}" is not a dashboard id (8 to 24 of a-z and 0-9)`,
})

// ── Grid ────────────────────────────────────────────────────────────────────

const isCell = (value: number, min: number): boolean => Number.isSafeInteger(value) && value >= min

/** `id` is the id of the widget placed here. */
export const GridItemSchema = z
  .object({ id: DashboardIdSchema, x: z.number(), y: z.number(), w: z.number(), h: z.number() })
  .refine((i) => isCell(i.x, 0) && isCell(i.y, 0) && isCell(i.w, 1) && isCell(i.h, 1), {
    error: (issue) => `${nameOf(issue.input)} is not on whole grid cells`,
  })
export type GridItem = z.infer<typeof GridItemSchema>

/** `id` is the id of the section. No height: a section is as tall as its content. */
export const SectionPosSchema = z
  .object({
    id: DashboardIdSchema,
    x: z.number(),
    y: z.number(),
    w: z.number(),
    widgets: z.array(GridItemSchema),
  })
  .refine((s) => isCell(s.x, 0) && isCell(s.y, 0) && isCell(s.w, 1), {
    error: (issue) => `${nameOf(issue.input)} is not on whole grid cells`,
  })
export type SectionPos = z.infer<typeof SectionPosSchema>

export const PageLayoutSchema = z.object({ sections: z.array(SectionPosSchema) })
export type PageLayout = z.infer<typeof PageLayoutSchema>

const PlacedSchema = z.object({ id: z.string() })

function nameOf(input: unknown): string {
  const placed = PlacedSchema.safeParse(input)
  return placed.success ? `"${placed.data.id}"` : 'an item'
}

// ── Widgets ─────────────────────────────────────────────────────────────────

export const CoreWidgetIdSchema = z.enum([
  'device-tile',
  'camera',
  'sensor-chart',
  'scene-button',
  'media-player',
])
export type CoreWidgetId = z.infer<typeof CoreWidgetIdSchema>

export const DashboardWidgetSourceSchema = z.enum(['core', 'addon', 'system'])
export type DashboardWidgetSource = z.infer<typeof DashboardWidgetSourceSchema>

export const DashboardWidgetSchema = z
  .object({
    id: DashboardIdSchema,
    source: DashboardWidgetSourceSchema,
    /** A `CoreWidgetId` for `core`, `<addonId>/<stableId>` for `addon`. */
    widgetId: z.string(),
    /** The only place a device id may appear: access is derived from here, never from `config`. */
    devices: z.array(z.number()),
    config: z.record(z.string(), z.unknown()),
  })
  .superRefine((widget, ctx) => {
    const refuse = (message: string): void => ctx.addIssue({ code: 'custom', message })
    if (widget.source === 'core' && !CoreWidgetIdSchema.safeParse(widget.widgetId).success) {
      refuse(`widget "${widget.id}" is an unknown core widget "${widget.widgetId}"`)
    }
    if (widget.devices.length > DASHBOARD_BOUNDS.devicesPerWidget) {
      refuse(`widget "${widget.id}" has over ${DASHBOARD_BOUNDS.devicesPerWidget} devices`)
    }
    const notWhole = widget.devices.find((device) => !Number.isSafeInteger(device))
    if (notWhole !== undefined) {
      refuse(`widget "${widget.id}" names ${notWhole}, which is not a device id`)
    }
    if (jsonBytes(widget.config) === null) {
      refuse(`widget "${widget.id}" has a config that is not JSON`)
    }
  })
export type DashboardWidget = z.infer<typeof DashboardWidgetSchema>

export const DashboardSectionSchema = z.object({
  id: DashboardIdSchema,
  title: z.string(),
  icon: z.string().optional(),
  /** Where the section came from; a record of origin, never a live link. */
  locationId: z.string().optional(),
  widgets: z.array(DashboardWidgetSchema),
})
export type DashboardSection = z.infer<typeof DashboardSectionSchema>

// ── Page ────────────────────────────────────────────────────────────────────

/** Every way `placed` is not exactly `expected`, once each. */
function placementProblems(
  placed: readonly string[],
  expected: readonly string[],
  kind: 'section' | 'widget',
): readonly string[] {
  const known = new Set(expected)
  const seen = new Set<string>()
  const problems: string[] = []
  for (const id of placed) {
    if (!known.has(id)) problems.push(`"${id}" names no ${kind} here`)
    else if (seen.has(id)) problems.push(`${kind} "${id}" is placed more than once`)
    seen.add(id)
  }
  for (const id of expected) {
    if (!seen.has(id)) problems.push(`${kind} "${id}" is not placed`)
  }
  return problems
}

function layoutProblems(
  layout: PageLayout,
  sections: readonly DashboardSection[],
  columns: number,
): readonly string[] {
  const byId = new Map(sections.map((section) => [section.id, section]))
  const problems = [
    ...placementProblems(
      layout.sections.map((pos) => pos.id),
      sections.map((section) => section.id),
      'section',
    ),
  ]
  for (const pos of layout.sections) {
    if (pos.x + pos.w > columns) problems.push(`section "${pos.id}" goes past column ${columns}`)
    for (const item of pos.widgets) {
      if (item.x + item.w > pos.w) {
        problems.push(`widget "${item.id}" goes past column ${pos.w} of section "${pos.id}"`)
      }
    }
    const section = byId.get(pos.id)
    if (!section) continue
    problems.push(
      ...placementProblems(
        pos.widgets.map((item) => item.id),
        section.widgets.map((widget) => widget.id),
        'widget',
      ).map((problem) => `section "${pos.id}": ${problem}`),
    )
  }
  return problems
}

export const DashboardPageSchema = z
  .object({
    id: DashboardIdSchema,
    title: z.string(),
    icon: z.string().optional(),
    sections: z.array(DashboardSectionSchema),
    /** Only the breakpoints a person edited; the client derives the others. */
    layouts: z.object({
      phone: PageLayoutSchema.optional(),
      tablet: PageLayoutSchema.optional(),
      desktop: PageLayoutSchema.optional(),
    }),
  })
  .superRefine((page, ctx) => {
    const refuse = (message: string): void =>
      ctx.addIssue({ code: 'custom', message: `page "${page.id}": ${message}` })
    const extra = page.sections[DASHBOARD_BOUNDS.sectionsPerPage]
    if (extra) {
      refuse(`section "${extra.id}" is over the ${DASHBOARD_BOUNDS.sectionsPerPage} of a page`)
    }
    let stored = 0
    for (const breakpoint of DashboardBreakpointSchema.options) {
      const layout = page.layouts[breakpoint]
      if (!layout) continue
      stored += 1
      for (const problem of layoutProblems(layout, page.sections, DASHBOARD_COLUMNS[breakpoint])) {
        refuse(`${breakpoint} layout: ${problem}`)
      }
    }
    if (stored === 0) refuse('needs at least one layout')
  })
export type DashboardPage = z.infer<typeof DashboardPageSchema>

// ── Document ────────────────────────────────────────────────────────────────

/** UTF-8 size of `value` as JSON, or `null` when JSON cannot carry it. */
function jsonBytes(value: unknown): number | null {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength
  } catch {
    return null
  }
}

function widgetsOf(pages: readonly DashboardPage[]): readonly DashboardWidget[] {
  return pages.flatMap((page) => page.sections.flatMap((section) => section.widgets))
}

function repeatedIds(pages: readonly DashboardPage[]): ReadonlySet<string> {
  const ids = pages.flatMap((page) => [
    page.id,
    ...page.sections.flatMap((section) => [section.id, ...section.widgets.map((w) => w.id)]),
  ])
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) repeated.add(id)
    seen.add(id)
  }
  return repeated
}

function heaviestPageId(pages: readonly DashboardPage[]): string {
  const weighed = pages.map((page) => ({ id: page.id, bytes: jsonBytes(page) ?? 0 }))
  return weighed.reduce((top, next) => (next.bytes > top.bytes ? next : top), { id: '', bytes: 0 })
    .id
}

export const DashboardContentSchema = z
  .object({
    title: z.string(),
    icon: z.string().optional(),
    pages: z.array(DashboardPageSchema),
  })
  .superRefine((content, ctx) => {
    const refuse = (message: string): void => ctx.addIssue({ code: 'custom', message })
    const { pages } = content
    if (pages.length === 0) refuse('a dashboard needs at least one page')
    const extraPage = pages[DASHBOARD_BOUNDS.pages]
    if (extraPage) {
      refuse(`page "${extraPage.id}" is over the ${DASHBOARD_BOUNDS.pages} of a dashboard`)
    }
    const extraWidget = widgetsOf(pages)[DASHBOARD_BOUNDS.widgets]
    if (extraWidget) {
      refuse(`widget "${extraWidget.id}" is over the ${DASHBOARD_BOUNDS.widgets} of a dashboard`)
    }
    for (const id of repeatedIds(pages)) refuse(`"${id}" is used more than once in the dashboard`)
    const bytes = jsonBytes(content)
    if (bytes !== null && bytes > DASHBOARD_BOUNDS.bytes) {
      refuse(
        `the dashboard is ${bytes} bytes, over ${DASHBOARD_BOUNDS.bytes}; its heaviest page is "${heaviestPageId(pages)}"`,
      )
    }
  })
export type DashboardContent = z.infer<typeof DashboardContentSchema>

// ── Device access ───────────────────────────────────────────────────────────

export type DashboardAccessLevel = 'view' | 'command'

/** What a widget opens on its devices for the people the dashboard is shared with. */
export const CORE_WIDGET_ACCESS: Readonly<Record<CoreWidgetId, DashboardAccessLevel>> = {
  'device-tile': 'command',
  'scene-button': 'command',
  'media-player': 'command',
  camera: 'view',
  'sensor-chart': 'view',
}

export interface DashboardDeviceUse {
  readonly level: DashboardAccessLevel
  /** A camera widget names it: snapshots and live view open too. */
  readonly camera: boolean
  /** A chart names it: its recent series opens too. */
  readonly chart: boolean
}

const VIEW_ONLY: DashboardDeviceUse = { level: 'view', camera: false, chart: false }

/** Addon and system widgets state no access yet, so they open the least. */
function useOf(widget: DashboardWidget): DashboardDeviceUse {
  if (widget.source !== 'core') return VIEW_ONLY
  const core = CoreWidgetIdSchema.safeParse(widget.widgetId)
  if (!core.success) return VIEW_ONLY
  return {
    level: CORE_WIDGET_ACCESS[core.data],
    camera: core.data === 'camera',
    chart: core.data === 'sensor-chart',
  }
}

function joinUses(a: DashboardDeviceUse, b: DashboardDeviceUse): DashboardDeviceUse {
  return {
    level: a.level === 'command' ? a.level : b.level,
    camera: a.camera || b.camera,
    chart: a.chart || b.chart,
  }
}

/** Every device the dashboard names, with the most any of its widgets opens on it. */
export function devicesOfDashboard(
  content: DashboardContent,
): ReadonlyMap<number, DashboardDeviceUse> {
  const uses = new Map<number, DashboardDeviceUse>()
  for (const widget of widgetsOf(content.pages)) {
    const use = useOf(widget)
    for (const device of widget.devices) {
      uses.set(device, joinUses(uses.get(device) ?? VIEW_ONLY, use))
    }
  }
  return uses
}
