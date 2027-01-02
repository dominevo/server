/**
 * The dashboard document (planning#765): what a person builds, what the hub stores, and which
 * devices it reaches. Pure zod, no I/O: the web app and the hub judge a document with the same rule.
 *
 * Page and hub can be of different versions, so what this one does not know (a key, a core widget) is
 * kept as it came, never stripped and never refused.
 */
import { z } from 'zod'
import { autoWidgetKey, autoWidgetProblem, autoWidgetReadings } from './dashboard-auto-widgets.js'
import { DASHBOARD_BACKGROUND_LENGTH } from './dashboard-background.js'
import {
  chipOf,
  DASHBOARD_CHIP_BOUNDS,
  type DashboardChip,
  DashboardChipSchema,
} from './dashboard-chips.js'
import { type DashboardBreakpoint, DashboardBreakpointSchema } from './dashboard-breakpoint.js'
import { DashboardIdSchema, deviceListProblems, isCell } from './dashboard-common.js'
import { placementProblems } from './dashboard-placement.js'
import { countRaw, heaviestRawPageId } from './dashboard-raw.js'
import { secondDeviceOf, secondFieldOf, secondProblems } from './dashboard-second.js'
import {
  conditionDevices,
  conditionReadings,
  DashboardWidgetLookSchema,
  DashboardWidgetTapSchema,
  DashboardWidgetVisibilitySchema,
  type NamedReading,
  widgetOptionProblems,
  widgetStyleOf,
} from './dashboard-widget-options.js'
import { type JsonWeightLimit, jsonBytes, jsonWeightUpTo, survivesJson } from './json-carried.js'
import type { KeepsUnknown } from './keeps-unknown.js'

export { type DashboardBreakpoint, DashboardBreakpointSchema } from './dashboard-breakpoint.js'
export { DashboardIdSchema } from './dashboard-common.js'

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
  chipsPerPage: 20,
  devicesPerWidget: 32,
  /** UTF-8 bytes of the serialized content. */
  bytes: 256 * 1024,
  /** Characters, for the dashboard, a page and a section alike. */
  titleLength: 120,
  iconLength: 64,
  locationIdLength: 128,
  widgetIdLength: 128,
  /** Height of one widget. */
  itemRows: 200,
  /** The last row a widget may reach in its section, or a section may start at on its page. */
  gridRows: 10_000,
} as const

/** How many dashboards one person can own. */
export const DASHBOARDS_PER_OWNER = 50

// ── Grid ────────────────────────────────────────────────────────────────────

const GridItemShape = z.object({
  id: DashboardIdSchema,
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
})

/** `id` is the id of the widget placed here. */
export const GridItemSchema: KeepsUnknown<typeof GridItemShape> = GridItemShape.loose().superRefine(
  (item, ctx) => {
    const refuse = (message: string): void =>
      ctx.addIssue({ code: 'custom', message: `widget "${item.id}" ${message}` })
    if (!(isCell(item.x, 0) && isCell(item.y, 0) && isCell(item.w, 1) && isCell(item.h, 1))) {
      refuse('is not on whole grid cells')
      return
    }
    const { itemRows, gridRows } = DASHBOARD_BOUNDS
    if (item.h > itemRows) refuse(`is over ${itemRows} rows tall`)
    if (item.y + item.h > gridRows) refuse(`goes past row ${gridRows}`)
  },
)
export type GridItem = z.infer<typeof GridItemSchema>

const SectionPosShape = z.object({
  id: DashboardIdSchema,
  x: z.number(),
  y: z.number(),
  w: z.number(),
  widgets: z.array(GridItemSchema),
})

/** `id` is the id of the section. No height: a section is as tall as its content. */
export const SectionPosSchema: KeepsUnknown<typeof SectionPosShape> =
  SectionPosShape.loose().superRefine((pos, ctx) => {
    if (isCell(pos.x, 0) && isCell(pos.y, 0, DASHBOARD_BOUNDS.gridRows) && isCell(pos.w, 1)) return
    ctx.addIssue({
      code: 'custom',
      message: `section "${pos.id}" is not on whole grid cells up to row ${DASHBOARD_BOUNDS.gridRows}`,
    })
  })
export type SectionPos = z.infer<typeof SectionPosSchema>

const PageLayoutShape = z.object({
  /**
   * In the order a person reads them. The order has a meaning of its own: `x` and `y` alone do not
   * tell it, and the client derives the other breakpoints from it. Store and return it unchanged.
   */
  sections: z.array(SectionPosSchema),
})

export const PageLayoutSchema: KeepsUnknown<typeof PageLayoutShape> = PageLayoutShape.loose()
export type PageLayout = z.infer<typeof PageLayoutSchema>

// ── Text ────────────────────────────────────────────────────────────────────

interface LabelledText {
  readonly title: string
  readonly icon?: string | undefined
  readonly locationId?: string | undefined
}

function textProblems(text: LabelledText): readonly string[] {
  const { titleLength, iconLength, locationIdLength } = DASHBOARD_BOUNDS
  const problems: string[] = []
  if (text.title.length > titleLength) problems.push(`has a title over ${titleLength} characters`)
  if ((text.icon ?? '').length > iconLength) {
    problems.push(`has an icon over ${iconLength} characters`)
  }
  if ((text.locationId ?? '').length > locationIdLength) {
    problems.push(`has a locationId over ${locationIdLength} characters`)
  }
  return problems
}

// ── Widgets ─────────────────────────────────────────────────────────────────

/** The core widgets this version draws; a document may name others. */
export const CoreWidgetIdSchema = z.enum([
  'device-tile',
  'camera',
  'sensor-chart',
  'scene-button',
  'media-player',
  'device-card',
  'camera-events',
  'agenda',
  'clock',
  'note',
  'auto-list',
  'computed-value',
  'battery',
  'weather',
  'energy',
  'room',
  'room-lights',
  'people',
  'attention',
  'system',
])
export type CoreWidgetId = z.infer<typeof CoreWidgetIdSchema>

export const DashboardWidgetSourceSchema = z.enum(['core', 'addon', 'system'])
export type DashboardWidgetSource = z.infer<typeof DashboardWidgetSourceSchema>

const CORE_WIDGET_ID = /^[a-z][a-z0-9-]{0,63}$/

function widgetIdProblem(source: DashboardWidgetSource, widgetId: string): string | null {
  const { widgetIdLength } = DASHBOARD_BOUNDS
  if (widgetId.length > widgetIdLength) return `has a widgetId over ${widgetIdLength} characters`
  if (source === 'core' && !CORE_WIDGET_ID.test(widgetId)) {
    return `has "${widgetId}", which is not a core widget id`
  }
  if (source === 'addon') {
    const [addonId = '', ...stableId] = widgetId.split('/')
    if (addonId.trim() === '' || stableId.join('/').trim() === '') {
      return `has "${widgetId}", which is not <addonId>/<stableId>`
    }
  }
  return null
}

const DashboardWidgetShape = z.object({
  id: DashboardIdSchema,
  source: DashboardWidgetSourceSchema,
  /** A core widget id for `core`, `<addonId>/<stableId>` for `addon`. */
  widgetId: z.string(),
  /** The only place that gives access to a device: never derived from `config` or `visible`. */
  devices: z.array(z.number()),
  config: z.record(z.string(), z.unknown()),
  /** `{ device }`, read by `secondDeviceOf`: another device the widget only reads. */
  second: z.unknown().optional(),
  look: DashboardWidgetLookSchema.optional(),
  /** What a tap opens; absent = what the widget does on its own. */
  tap: DashboardWidgetTapSchema.optional(),
  /** When it is shown; absent = always. It tidies the page, it protects nothing. */
  visible: DashboardWidgetVisibilitySchema.optional(),
})

export const DashboardWidgetSchema: KeepsUnknown<typeof DashboardWidgetShape> =
  DashboardWidgetShape.loose().superRefine((widget, ctx) => {
    const refuse = (message: string): void =>
      ctx.addIssue({ code: 'custom', message: `widget "${widget.id}" ${message}` })
    const badId = widgetIdProblem(widget.source, widget.widgetId)
    if (badId !== null) refuse(badId)
    for (const problem of deviceListProblems(widget.devices, DASHBOARD_BOUNDS.devicesPerWidget)) {
      refuse(problem)
    }
    if (!survivesJson(widget.config)) refuse('has a config that JSON does not carry unchanged')
    for (const problem of widgetOptionProblems(widget)) refuse(problem)
    for (const problem of secondProblems(widget)) refuse(problem)
  })
export type DashboardWidget = z.infer<typeof DashboardWidgetSchema>

const DashboardSectionShape = z.object({
  id: DashboardIdSchema,
  title: z.string(),
  icon: z.string().optional(),
  /** Where the section came from; a record of origin, never a live link. */
  locationId: z.string().optional(),
  widgets: z.array(DashboardWidgetSchema),
})

export const DashboardSectionSchema: KeepsUnknown<typeof DashboardSectionShape> =
  DashboardSectionShape.loose().superRefine((section, ctx) => {
    for (const problem of textProblems(section)) {
      ctx.addIssue({ code: 'custom', message: `section "${section.id}" ${problem}` })
    }
  })
export type DashboardSection = z.infer<typeof DashboardSectionSchema>

// ── Page ────────────────────────────────────────────────────────────────────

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

const PageLayoutsShape = z.object({
  phone: PageLayoutSchema.optional(),
  tablet: PageLayoutSchema.optional(),
  desktop: PageLayoutSchema.optional(),
})

const PageLayoutsSchema: KeepsUnknown<typeof PageLayoutsShape> = PageLayoutsShape.loose()

const DashboardPageShape = z.object({
  id: DashboardIdSchema,
  title: z.string(),
  icon: z.string().optional(),
  sections: z.array(DashboardSectionSchema),
  /** Only the breakpoints a person edited; the client derives the others. */
  layouts: PageLayoutsSchema,
  /** The quick chips, in display order. Absent or empty = no strip. */
  chips: z.array(DashboardChipSchema).optional(),
  /** One of `DASHBOARD_BACKGROUNDS`, read by `dashboardBackgroundOf`. Absent = today's page. */
  background: z.string().optional(),
})

export const DashboardPageSchema: KeepsUnknown<typeof DashboardPageShape> =
  DashboardPageShape.loose().superRefine((page, ctx) => {
    const refuse = (message: string): void =>
      ctx.addIssue({ code: 'custom', message: `page "${page.id}": ${message}` })
    for (const problem of textProblems(page)) refuse(problem)
    const extraChip = page.chips?.[DASHBOARD_BOUNDS.chipsPerPage]
    if (extraChip) {
      refuse(`chip "${extraChip.id}" is over the ${DASHBOARD_BOUNDS.chipsPerPage} chips of a page`)
    }
    if ((page.background ?? '').length > DASHBOARD_BACKGROUND_LENGTH) {
      refuse(`has a background over ${DASHBOARD_BACKGROUND_LENGTH} characters`)
    }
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

function widgetsOf(pages: readonly DashboardPage[]): readonly DashboardWidget[] {
  return pages.flatMap((page) => page.sections.flatMap((section) => section.widgets))
}

function chipsIn(pages: readonly DashboardPage[]): readonly DashboardChip[] {
  return pages.flatMap((page) => page.chips ?? [])
}

function repeatedIds(pages: readonly DashboardPage[]): ReadonlySet<string> {
  const ids = pages.flatMap((page) => [
    page.id,
    ...page.sections.flatMap((section) => [section.id, ...section.widgets.map((w) => w.id)]),
    ...(page.chips ?? []).map((chip) => chip.id),
  ])
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) repeated.add(id)
    seen.add(id)
  }
  return repeated
}

/** The taps that open a page the dashboard does not have. */
function strayTaps(pages: readonly DashboardPage[]): readonly string[] {
  const known = new Set(pages.map((page) => page.id))
  return widgetsOf(pages).flatMap(({ id, tap }) =>
    tap?.kind === 'page' && !known.has(tap.pageId)
      ? [`widget "${id}" opens page "${tap.pageId}", which is not in the dashboard`]
      : [],
  )
}

function heaviestPageId(pages: readonly DashboardPage[]): string {
  const weighed = pages.map((page) => ({ id: page.id, bytes: jsonBytes(page) ?? 0 }))
  return weighed.reduce((top, next) => (next.bytes > top.bytes ? next : top), { id: '', bytes: 0 })
    .id
}

const DashboardContentShape = z.object({
  title: z.string(),
  icon: z.string().optional(),
  pages: z.array(DashboardPageSchema),
})

const JudgedContentSchema: KeepsUnknown<typeof DashboardContentShape> =
  DashboardContentShape.loose().superRefine((content, ctx) => {
    const refuse = (message: string): void => ctx.addIssue({ code: 'custom', message })
    const { pages } = content
    for (const problem of textProblems(content)) refuse(`the dashboard ${problem}`)
    if (pages.length === 0) refuse('a dashboard needs at least one page')
    const extraPage = pages[DASHBOARD_BOUNDS.pages]
    if (extraPage) {
      refuse(`page "${extraPage.id}" is over the ${DASHBOARD_BOUNDS.pages} of a dashboard`)
    }
    const extraWidget = widgetsOf(pages)[DASHBOARD_BOUNDS.widgets]
    if (extraWidget) {
      refuse(`widget "${extraWidget.id}" is over the ${DASHBOARD_BOUNDS.widgets} of a dashboard`)
    }
    for (const problem of strayTaps(pages)) refuse(problem)
    for (const id of repeatedIds(pages)) refuse(`"${id}" is used more than once in the dashboard`)
    const bytes = jsonBytes(content)
    // A key this version does not know can hold anything; only `config` was looked into above.
    if (bytes === null) {
      const page = pages.find((candidate) => jsonBytes(candidate) === null)
      refuse(page ? `page "${page.id}" is not JSON` : 'the dashboard is not JSON')
    } else if (bytes > DASHBOARD_BOUNDS.bytes) {
      refuse(
        `the dashboard is ${bytes} bytes, over ${DASHBOARD_BOUNDS.bytes}; its heaviest page is "${heaviestPageId(pages)}"`,
      )
    }
  })

/** What a legal document can hold: pages, sections, widgets and chips, and their places. */
const MOST_ENTRIES: number = (() => {
  const { pages, sectionsPerPage, widgets, chipsPerPage } = DASHBOARD_BOUNDS
  const placed = pages * sectionsPerPage + widgets
  return pages + pages * chipsPerPage + placed * (1 + DashboardBreakpointSchema.options.length)
})()
const MOST_DEVICES: number =
  DASHBOARD_BOUNDS.widgets * (DASHBOARD_BOUNDS.devicesPerWidget + 1) +
  DASHBOARD_BOUNDS.pages * DASHBOARD_BOUNDS.chipsPerPage * DASHBOARD_CHIP_BOUNDS.devices

/** A key that is written takes four bytes or more, so only members left out can reach this. */
const WEIGHT_LIMIT: JsonWeightLimit = {
  bytes: DASHBOARD_BOUNDS.bytes,
  keys: DASHBOARD_BOUNDS.bytes / 4,
}

/**
 * What stops a document before anything walks it, or `null`. What arrives can be a hundred times
 * the largest legal document, and one problem for each of its entries is more than a parser can
 * hand on. Nothing stopped here could have passed `JudgedContentSchema`, which judges the exact
 * size and names the entry that is one too many.
 */
function oversize(content: unknown): string | null {
  const { bytes, pages } = DASHBOARD_BOUNDS
  const { over } = jsonWeightUpTo(content, WEIGHT_LIMIT)
  if (over === 'keys') return 'the dashboard has more keys than one can hold'
  if (over === 'foreign') return 'the dashboard is not JSON'
  if (over === 'bytes') {
    const heaviest = heaviestRawPageId(content, pages, WEIGHT_LIMIT)
    const named = heaviest === null ? '' : `; its heaviest page is "${heaviest}"`
    return `the dashboard is over ${bytes} bytes${named}`
  }
  const { entries, devices } = countRaw(content, DashboardBreakpointSchema.options)
  if (entries <= MOST_ENTRIES && devices <= MOST_DEVICES) return null
  return 'the dashboard has more pages, sections, widgets, chips, places or devices than one can hold'
}

export const DashboardContentSchema: KeepsUnknown<typeof DashboardContentShape> = z
  .custom<z.input<typeof DashboardContentShape>>()
  .superRefine((content, ctx) => {
    const message = oversize(content)
    if (message !== null) ctx.addIssue({ code: 'custom', message })
  })
  .pipe(JudgedContentSchema)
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
  'device-card': 'command',
  'camera-events': 'view',
  agenda: 'view',
  clock: 'view',
  note: 'view',
  'auto-list': 'view',
  'computed-value': 'view',
  battery: 'view',
  weather: 'view',
  energy: 'view',
  room: 'view',
  'room-lights': 'view',
  people: 'view',
  attention: 'view',
  system: 'view',
}

export interface DashboardDeviceUse {
  readonly level: DashboardAccessLevel
  /** A camera widget names it: snapshots and live view open too. */
  readonly camera: boolean
  /** A chart names it, or a tile drawn as one: its recent series opens too. */
  readonly chart: boolean
}

const VIEW_ONLY: DashboardDeviceUse = { level: 'view', camera: false, chart: false }

/**
 * A device drawn as the line of its day reads its history. What the device is, is not known here, so
 * one that has no such line and carries the style counts too.
 */
const isChartOfDevice = (id: CoreWidgetId, { look }: DashboardWidget): boolean =>
  id === 'device-tile' && widgetStyleOf(look) === 'chart'

/** Addon, system and unknown core widgets state no access here, so they open the least. */
function useOf(widget: DashboardWidget): DashboardDeviceUse {
  if (widget.source !== 'core') return VIEW_ONLY
  const core = CoreWidgetIdSchema.safeParse(widget.widgetId)
  if (!core.success) return VIEW_ONLY
  return {
    level: CORE_WIDGET_ACCESS[core.data],
    camera: core.data === 'camera',
    chart: core.data === 'sensor-chart' || isChartOfDevice(core.data, widget),
  }
}

/** Only the tap that runs the command opens it; people and unknown sources are only looked at. */
function useOfChip(chip: DashboardChip): DashboardDeviceUse {
  return chipOf(chip)?.tap === 'action' ? { ...VIEW_ONLY, level: 'command' } : VIEW_ONLY
}

function joinUses(a: DashboardDeviceUse, b: DashboardDeviceUse): DashboardDeviceUse {
  return {
    level: a.level === 'command' ? a.level : b.level,
    camera: a.camera || b.camera,
    chart: a.chart || b.chart,
  }
}

const secondsIn = (pages: readonly DashboardPage[]): readonly number[] =>
  widgetsOf(pages).flatMap((widget) => secondDeviceOf(widget) ?? [])

/** Every device the dashboard names, with the most any of its widgets or chips opens on it. */
export function devicesOfDashboard(
  content: DashboardContent,
): ReadonlyMap<number, DashboardDeviceUse> {
  const uses = new Map<number, DashboardDeviceUse>()
  const named = [
    ...widgetsOf(content.pages).map((widget) => ({ devices: widget.devices, use: useOf(widget) })),
    ...chipsIn(content.pages).map((chip) => ({ devices: chip.devices, use: useOfChip(chip) })),
    ...secondsIn(content.pages).map((device) => ({ devices: [device], use: VIEW_ONLY })),
  ]
  for (const { devices, use } of named) {
    for (const device of devices) {
      uses.set(device, joinUses(uses.get(device) ?? VIEW_ONLY, use))
    }
  }
  return uses
}

/**
 * The devices the visibility conditions read. A dashboard gives no access to them, so they are not
 * in `devicesOfDashboard`: each person's condition is judged on what that person reaches anyway.
 */
export function conditionDevicesOf(content: DashboardContent): ReadonlySet<number> {
  return new Set(
    widgetsOf(content.pages).flatMap(({ visible }) =>
      visible?.when === undefined ? [] : [...conditionDevices(visible.when)],
    ),
  )
}

/** The devices the computed values read. Like a condition, reading one here opens nothing. */
export function computedDevicesOf(content: DashboardContent): ReadonlySet<number> {
  return new Set(
    widgetsOf(content.pages).flatMap((widget) =>
      autoWidgetReadings(widget).map(({ deviceId }) => deviceId),
    ),
  )
}

/** The devices the dashboard reads without opening them to anybody. */
export function devicesOnlyRead(content: DashboardContent): ReadonlySet<number> {
  return new Set([...conditionDevicesOf(content), ...computedDevicesOf(content)])
}

/**
 * Every device the document names: what it opens, what it only reads, and a second device left on a
 * widget that does not draw one. That one opens nothing and is read by nobody; it is still a device
 * written here, so it leaves with its device and stays out of the copy of who cannot see it.
 */
export function devicesNamedBy(content: DashboardContent): ReadonlySet<number> {
  return new Set([
    ...devicesOfDashboard(content).keys(),
    ...devicesOnlyRead(content),
    ...widgetsOf(content.pages).flatMap((widget) => secondFieldOf(widget) ?? []),
  ])
}

export interface DashboardReading extends NamedReading {
  readonly widgetId: string
}

/** Every field of a device the dashboard names, in a condition or in a computed value. */
export function readingsOfDashboard(content: DashboardContent): readonly DashboardReading[] {
  return widgetsOf(content.pages).flatMap((widget) =>
    [
      ...(widget.visible?.when === undefined ? [] : conditionReadings(widget.visible.when)),
      ...autoWidgetReadings(widget),
    ].map((reading) => ({ ...reading, widgetId: widget.id })),
  )
}

/**
 * The widgets that work out something `stored` does not: what only an administrator may save. By
 * what is worked out, not by widget, so moving or repeating one is no change.
 */
export function newAutoWidgets(
  stored: DashboardContent | null,
  next: DashboardContent,
): readonly string[] {
  const known = new Set(stored === null ? [] : widgetsOf(stored.pages).map(autoWidgetKey))
  return widgetsOf(next.pages).flatMap((widget) => {
    const key = autoWidgetKey(widget)
    return key === null || known.has(key) ? [] : [widget.id]
  })
}

/**
 * What is wrong with the automatic widgets of `next`, for whoever saves it. Not part of the schema,
 * so that a page made on a newer hub still opens after an update is taken back: a widget this
 * version cannot work out is drawn as unknown, and may stay in a document that already has it.
 */
export function unreadableAutoWidgets(
  stored: DashboardContent | null,
  next: DashboardContent,
): readonly string[] {
  const problemOf = (widget: DashboardWidget): readonly [string, string] | null => {
    const problem = autoWidgetProblem(widget)
    return problem === null ? null : [`${autoWidgetKey(widget)} ${problem}`, problem]
  }
  const known = new Set(
    stored === null ? [] : widgetsOf(stored.pages).map((widget) => problemOf(widget)?.[0]),
  )
  return widgetsOf(next.pages).flatMap((widget) => {
    const found = problemOf(widget)
    return found === null || known.has(found[0]) ? [] : [`widget "${widget.id}" ${found[1]}`]
  })
}
