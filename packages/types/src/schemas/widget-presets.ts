/**
 * The preset trees of the widget engine (planning#1399): ordinary v2 designs the hub serves with a
 * `presetId`, duplicable and editable. They are the trees the native host's specs decode and
 * interpret (`Tests/Fixtures/presets/*.json` of the viewer, one design per template with every size
 * class inside) copied verbatim, plus the calendar presets (`WidgetCalendarPresets.swift`), whose
 * tree builders are ported function for function.
 *
 * The same trees are what the v1 -> v2 conversion lays over a stored template design
 * (`widget-design-v1.ts`): `TEMPLATE_TREES` holds, per template, the tree of every size class with
 * the source key `main`; a class the native fixture does not draw is built from the schema doc.
 * Pure data: no I/O, safe to import from the hub and from a migration.
 */
import type {
  WidgetCalendarOptions,
  WidgetDesign,
  WidgetNode,
  WidgetSizeClass,
  WidgetSource,
} from './widget-design.js'
import { WIDGET_ADMIN_SOURCE_KINDS, widgetNodeChildren } from './widget-design.js'

export type WidgetTrees = Partial<Record<WidgetSizeClass, WidgetNode>>

// ── Small constructors (the field order of the native fixtures) ──────────────

const text = (
  bind: string,
  props: Omit<Extract<WidgetNode, { kind: 'text' }>, 'kind' | 'bind'> = {},
): WidgetNode => ({ kind: 'text', bind, ...props })

const icon = (
  bind: string,
  props: Omit<Extract<WidgetNode, { kind: 'icon' }>, 'kind' | 'bind'> = {},
): WidgetNode => ({ kind: 'icon', bind, ...props })

const DESIGN_ICON = 'design.icon'
const DESIGN_NAME = 'design.name'

// ── The native fixtures, tree for tree ───────────────────────────────────────

const DEVICE_STATE: WidgetTrees = {
  small: {
    kind: 'column',
    pad: 'm',
    space: 'xs',
    children: [
      icon(DESIGN_ICON, { size: 'xl', ink: 'accent' }),
      { kind: 'spacer' },
      text(DESIGN_NAME, { size: 's', ink: 'muted' }),
      text('main.text', { size: 'l', weight: 'semibold', lines: 2, shrink: true }),
    ],
  },
  accessoryCircular: {
    kind: 'column',
    align: 'center',
    children: [icon(DESIGN_ICON, { size: 'l' })],
  },
  accessoryRectangular: {
    kind: 'row',
    space: 's',
    align: 'center',
    children: [
      icon(DESIGN_ICON, { size: 'l' }),
      {
        kind: 'column',
        children: [
          text(DESIGN_NAME, { size: 's', ink: 'muted' }),
          text('main.text', { size: 'm', weight: 'semibold' }),
        ],
      },
    ],
  },
  accessoryInline: text('main.text', { size: 's' }),
}

const VALUE: WidgetTrees = {
  small: {
    kind: 'column',
    pad: 'm',
    space: 'xs',
    children: [
      icon(DESIGN_ICON, { size: 'l', ink: 'accent' }),
      { kind: 'spacer' },
      text(DESIGN_NAME, { size: 's', ink: 'muted' }),
      { kind: 'value', bind: 'main', size: 'xxl', weight: 'semibold' },
    ],
  },
  accessoryCircular: {
    kind: 'column',
    align: 'center',
    children: [text('main.number', { size: 'l', weight: 'semibold', shrink: true })],
  },
  accessoryRectangular: {
    kind: 'column',
    children: [
      text(DESIGN_NAME, { size: 's', ink: 'muted' }),
      { kind: 'value', bind: 'main', size: 'l', weight: 'semibold' },
    ],
  },
  accessoryInline: { kind: 'value', bind: 'main', size: 's' },
}

const GAUGE: WidgetTrees = {
  small: {
    kind: 'column',
    pad: 'm',
    space: 'xs',
    align: 'center',
    children: [
      {
        kind: 'gauge',
        bind: 'main',
        style: 'ring',
        size: 'xl',
        ink: 'accent',
        center: text('main.number', { size: 'l', weight: 'semibold' }),
      },
      text(DESIGN_NAME, { size: 's', ink: 'muted' }),
    ],
  },
  accessoryCircular: {
    kind: 'gauge',
    bind: 'main',
    style: 'ring',
    size: 'l',
    ink: 'accent',
    center: text('main.number', { size: 's' }),
  },
}

const CAMERA: WidgetTrees = {
  small: { kind: 'column', children: [{ kind: 'image', bind: 'cam' }] },
  medium: { kind: 'column', children: [{ kind: 'image', bind: 'cam' }] },
}

/** A metric reads one value: the hub keeps no metric history, so no `sparkline` is offered over it. */
const METRIC_VALUE: WidgetTrees = {
  medium: {
    kind: 'column',
    pad: 'm',
    space: 'xs',
    children: [
      text(DESIGN_NAME, { size: 's', ink: 'muted' }),
      { kind: 'value', bind: 'cpu', size: 'xl', weight: 'semibold' },
    ],
  },
}

const RUNNING: WidgetTrees = {
  medium: {
    kind: 'column',
    pad: 'm',
    space: 's',
    children: [
      {
        kind: 'list',
        of: 'run.items',
        axis: 'column',
        space: 's',
        limit: 3,
        item: {
          kind: 'row',
          space: 's',
          align: 'center',
          children: [
            icon('$.icon', { size: 'm', ink: 'tone' }),
            text('$.title', { size: 's', shrink: true }),
            { kind: 'spacer' },
            text('$.timer', { size: 'm', weight: 'semibold', ink: 'tone' }),
          ],
        },
      },
    ],
  },
}

const TILES: WidgetTrees = {
  medium: {
    kind: 'row',
    pad: 'm',
    space: 's',
    children: [
      {
        kind: 'list',
        of: 't.items',
        axis: 'row',
        space: 's',
        limit: 3,
        item: { kind: 'device-tile', bind: '$' },
      },
    ],
  },
}

/** One `row[caption muted, spacer, value]` of a multi tree. */
const multiRow = (key: string): WidgetNode => ({
  kind: 'row',
  space: 's',
  children: [
    text(`${key}.label`, { size: 'm', ink: 'muted' }),
    { kind: 'spacer' },
    { kind: 'value', bind: key, size: 'm', weight: 'semibold' },
  ],
})

/** The multi trees over `keys` (at most 4 rows at medium, the first two at small). */
export function multiTrees(keys: readonly string[]): WidgetTrees {
  const rows = keys.slice(0, 4)
  const small = keys.slice(0, 2)
  return {
    medium: {
      kind: 'column',
      pad: 'm',
      space: 's',
      children: [text(DESIGN_NAME, { size: 's', ink: 'muted' }), ...rows.map(multiRow)],
    },
    small: {
      kind: 'column',
      pad: 'm',
      space: 'xs',
      children: small.flatMap((key): WidgetNode[] => [
        text(`${key}.label`, { size: 's', ink: 'muted' }),
        { kind: 'value', bind: key, size: 'm', weight: 'semibold' },
      ]),
    },
  }
}

// ── The classes the fixtures leave out, built from the schema doc (section 1) ─

const VALUE_TITLE_ROW: WidgetNode = {
  kind: 'row',
  space: 's',
  align: 'center',
  children: [icon(DESIGN_ICON, { size: 's' }), text(DESIGN_NAME, { size: 's', ink: 'muted' })],
}

const DEVICE_STATE_EXTRA: WidgetTrees = {
  medium: {
    kind: 'row',
    pad: 'm',
    space: 'm',
    align: 'center',
    children: [
      icon(DESIGN_ICON, { size: 'xl' }),
      {
        kind: 'column',
        children: [
          text(DESIGN_NAME, { size: 's', ink: 'muted' }),
          text('main.text', { size: 'l', weight: 'semibold' }),
        ],
      },
    ],
  },
}

const VALUE_EXTRA: WidgetTrees = {
  medium: {
    kind: 'row',
    pad: 'm',
    space: 'm',
    align: 'center',
    children: [
      icon(DESIGN_ICON, { size: 'xl', ink: 'accent' }),
      {
        kind: 'column',
        children: [
          text(DESIGN_NAME, { size: 's', ink: 'muted' }),
          { kind: 'value', bind: 'main', size: 'xl', weight: 'semibold' },
        ],
      },
    ],
  },
}

const GAUGE_EXTRA: WidgetTrees = {
  medium: {
    kind: 'row',
    pad: 'm',
    space: 'm',
    align: 'center',
    children: [
      {
        kind: 'gauge',
        bind: 'main',
        style: 'ring',
        size: 'xl',
        ink: 'accent',
        center: text('main.number', { size: 'm', weight: 'semibold' }),
      },
      {
        kind: 'column',
        children: [
          text(DESIGN_NAME, { size: 's', ink: 'muted' }),
          text('main.text', { size: 'l', weight: 'semibold' }),
        ],
      },
    ],
  },
  accessoryRectangular: {
    kind: 'column',
    space: 'xs',
    children: [
      VALUE_TITLE_ROW,
      text('main.text', { size: 'm', weight: 'semibold' }),
      { kind: 'gauge', bind: 'main', style: 'bar', size: 's', ink: 'accent' },
    ],
  },
  accessoryInline: { kind: 'value', bind: 'main', size: 's' },
}

const CAMERA_EXTRA: WidgetTrees = {
  accessoryCircular: icon(DESIGN_ICON, { size: 'l' }),
  accessoryRectangular: icon(DESIGN_ICON, { size: 'l' }),
  accessoryInline: text(DESIGN_NAME, { size: 's' }),
}

/** The v1 template words, which now only a migration reads. */
export type LegacyWidgetTemplate = 'device-state' | 'value' | 'gauge' | 'camera-snapshot' | 'multi'

/** Per v1 template, the tree of every size class it drew, with its source key `main` (`cam` for a camera). */
export const TEMPLATE_TREES: Record<Exclude<LegacyWidgetTemplate, 'multi'>, WidgetTrees> = {
  'device-state': { ...DEVICE_STATE_EXTRA, ...DEVICE_STATE },
  value: { ...VALUE_EXTRA, ...VALUE },
  gauge: { ...GAUGE_EXTRA, ...GAUGE },
  'camera-snapshot': { ...CAMERA_EXTRA, ...CAMERA },
}

/** The source key every single-source template tree binds. */
export const TEMPLATE_SOURCE_KEY = 'main'
/** The source key of the camera template's tree. */
export const CAMERA_SOURCE_KEY = 'cam'

/** `tree` with every bind that names source `from` (`from`, `from.field`) naming `to` instead. */
export function rekeyTree(node: WidgetNode, from: string, to: string): WidgetNode {
  if (from === to) return node
  const bind = (value: string | undefined): string | undefined => {
    if (value === undefined) return undefined
    if (value === from) return to
    return value.startsWith(`${from}.`) ? `${to}${value.slice(from.length)}` : value
  }
  const rebind = <T extends { bind: string }>(n: T): T => ({ ...n, bind: bind(n.bind) ?? n.bind })
  switch (node.kind) {
    case 'row':
    case 'column':
    case 'grid':
      return { ...node, children: node.children.map((c) => rekeyTree(c, from, to)) }
    case 'list':
      return {
        ...node,
        of: bind(node.of) ?? node.of,
        item: rekeyTree(node.item, from, to),
        ...(node.overflow ? { overflow: rekeyTree(node.overflow, from, to) } : {}),
        ...(node.empty ? { empty: rekeyTree(node.empty, from, to) } : {}),
      }
    case 'text': {
      const next = bind(node.bind)
      return next === undefined ? node : { ...node, bind: next }
    }
    case 'icon': {
      const next = bind(node.bind)
      return next === undefined ? node : { ...node, bind: next }
    }
    case 'value':
    case 'sparkline':
    case 'image':
    case 'device-tile':
      return rebind(node)
    case 'gauge':
      return {
        ...rebind(node),
        ...(node.center ? { center: rekeyTree(node.center, from, to) } : {}),
      }
    case 'button':
      return { ...node, child: rekeyTree(node.child, from, to) }
    case 'timeline':
    case 'spacer':
    case 'swatch':
      return node
  }
}

/** How many nodes a tree holds (the preset specs count with it). */
export function widgetTreeSize(node: WidgetNode): number {
  return 1 + widgetNodeChildren(node).reduce((sum, child) => sum + widgetTreeSize(child), 0)
}

// ── The calendar presets (ported from WidgetCalendarPresets.swift) ───────────

export type WidgetCalendarView = 'agenda' | 'week' | 'month' | 'day'
type CalendarSizeName = 'small' | 'medium' | 'large'

const CALENDAR_ALLOWED_VIEWS: Record<CalendarSizeName, readonly WidgetCalendarView[]> = {
  small: ['agenda', 'day'],
  medium: ['week', 'agenda', 'day'],
  large: ['month', 'week'],
}

/** The configured view when the size can draw it, the size's own default otherwise. */
export function effectiveCalendarView(
  view: WidgetCalendarView,
  size: CalendarSizeName,
): WidgetCalendarView {
  const allowed = CALENDAR_ALLOWED_VIEWS[size]
  return allowed.includes(view) ? view : (allowed[0] ?? 'agenda')
}

const calText = (
  bind: string,
  size: Extract<WidgetNode, { kind: 'text' }>['size'] = 's',
  weight: Extract<WidgetNode, { kind: 'text' }>['weight'] = 'regular',
  ink: Extract<WidgetNode, { kind: 'text' }>['ink'] = 'foreground',
  extra: Partial<Pick<Extract<WidgetNode, { kind: 'text' }>, 'shrink' | 'inkBind' | 'grow'>> = {},
): WidgetNode => ({ kind: 'text', bind, size, weight, ink, ...extra })

const chevron = (
  action: Extract<WidgetNode, { kind: 'button' }>['action'],
  key: string,
): WidgetNode => ({
  kind: 'button',
  action,
  child: { kind: 'icon', key, size: 's', ink: 'muted' },
})

const CALENDAR_HEADER: WidgetNode = {
  kind: 'row',
  space: 's',
  align: 'center',
  children: [
    chevron('calendar.previous', 'chevron-left'),
    calText('cal.title', 'm', 'semibold', 'foreground', { shrink: true }),
    { kind: 'spacer' },
    {
      kind: 'button',
      action: 'calendar.today',
      child: calText('cal.todayLabel', 's', 'regular', 'primary'),
    },
    chevron('calendar.next', 'chevron-right'),
  ],
}

const CALENDAR_BANNER = calText('cal.banner', 'xs', 'regular', 'warning')

const calColumn = (children: WidgetNode[], pad: 's' | 'm' = 'm'): WidgetNode => ({
  kind: 'column',
  pad,
  space: 'xs',
  children,
})

const calMore = calText('$.moreText', 'xs', 'regular', 'muted')

const calAgenda = (limit: number): WidgetNode =>
  calColumn([
    CALENDAR_HEADER,
    CALENDAR_BANNER,
    {
      kind: 'list',
      of: 'cal.rows',
      axis: 'column',
      space: 'xs',
      limit,
      item: {
        kind: 'row',
        space: 's',
        align: 'center',
        children: [
          { kind: 'swatch', ink: 'data', size: 's' },
          calText('$.when', 's', 'regular', 'muted'),
          calText('$.title', 's', 'regular', 'foreground', { shrink: true }),
        ],
      },
      overflow: calMore,
      empty: calText('cal.emptyText', 's', 'regular', 'muted'),
    },
  ])

/** A column per day: the weekday and the date (today in the primary ink), then the day's events. */
const calWeek = (events: number): WidgetNode =>
  calColumn([
    CALENDAR_HEADER,
    CALENDAR_BANNER,
    {
      kind: 'list',
      of: 'cal.days',
      axis: 'row',
      space: 'xs',
      limit: 7,
      item: {
        kind: 'column',
        space: 'xs',
        grow: true,
        children: [
          calText('$.weekday', 'xs', 'regular', 'muted'),
          calText('$.label', 'xs', 'semibold', 'foreground', { inkBind: '$.todayInk' }),
          {
            kind: 'list',
            of: '$.events',
            axis: 'column',
            space: 'none',
            limit: events,
            item: calText('$.title', 'xs', 'regular', 'data', { shrink: true }),
            overflow: calMore,
          },
        ],
      },
    },
  ])

/** The day on a time axis: the all-day events on top, the timed ones in columns where they overlap. */
const calDay = (allDay: number): WidgetNode =>
  calColumn(
    [
      CALENDAR_HEADER,
      CALENDAR_BANNER,
      {
        kind: 'list',
        of: 'cal.allDay',
        axis: 'column',
        space: 'none',
        limit: allDay,
        item: {
          kind: 'row',
          space: 's',
          align: 'center',
          children: [
            { kind: 'swatch', ink: 'data', size: 's' },
            calText('$.title', 's', 'regular', 'foreground', { shrink: true }),
          ],
        },
        overflow: calMore,
      },
      {
        kind: 'timeline',
        of: 'cal.timeline',
        ticks: 'cal.ticks',
        from: 'cal.axisFrom',
        to: 'cal.axisTo',
        now: 'cal.axisNow',
        size: 'xs',
      },
    ],
    's',
  )

const CAL_MONTH: WidgetNode = {
  kind: 'column',
  pad: 's',
  space: 'xs',
  children: [
    calText('cal.title', 'm', 'semibold'),
    {
      kind: 'list',
      of: 'cal.weekdays',
      axis: 'row',
      space: 'xs',
      limit: 7,
      item: calText('$.label', 'xs', 'regular', 'muted', { grow: true }),
    },
    {
      kind: 'list',
      of: 'cal.weeks',
      axis: 'column',
      space: 'xs',
      limit: 6,
      item: {
        kind: 'row',
        space: 'xs',
        children: [
          calText('$.weekNumber', 'xs', 'regular', 'subtle'),
          {
            kind: 'list',
            of: '$.days',
            axis: 'row',
            space: 'xs',
            limit: 7,
            item: {
              kind: 'column',
              space: 'none',
              dimUnless: '$.inPeriod',
              grow: true,
              children: [
                calText('$.label', 'xs', 'semibold', 'foreground', { inkBind: '$.todayInk' }),
                {
                  kind: 'list',
                  of: '$.events',
                  axis: 'column',
                  space: 'none',
                  limit: 2,
                  item: calText('$.title', 'xs', 'regular', 'data', { shrink: true }),
                  overflow: calMore,
                },
              ],
            },
          },
        ],
      },
    },
  ],
}

/** The next event, and the one after it. */
const CAL_RECTANGULAR: WidgetNode = {
  kind: 'list',
  of: 'cal.upcoming',
  axis: 'column',
  space: 'none',
  limit: 2,
  item: {
    kind: 'column',
    space: 'none',
    children: [
      calText('$.title', 's', 'semibold', 'foreground', { shrink: true }),
      calText('$.when', 'xs', 'regular', 'muted'),
    ],
  },
  empty: calText('cal.emptyText', 'xs', 'regular', 'muted'),
}

/** The day of the month under its weekday. */
const CAL_CIRCULAR: WidgetNode = {
  kind: 'column',
  space: 'none',
  align: 'center',
  children: [
    calText('cal.weekdayName', 'xs', 'regular', 'muted'),
    calText('cal.dayNumber', 'xl', 'semibold'),
  ],
}

const CAL_INLINE: WidgetNode = {
  kind: 'list',
  of: 'cal.upcoming',
  axis: 'row',
  space: 's',
  limit: 1,
  item: {
    kind: 'row',
    space: 's',
    children: [
      calText('$.when'),
      calText('$.title', 's', 'regular', 'foreground', { shrink: true }),
    ],
  },
  empty: calText('cal.emptyText'),
}

function calendarTree(view: WidgetCalendarView, size: CalendarSizeName): WidgetNode {
  switch (effectiveCalendarView(view, size)) {
    case 'agenda':
      return calAgenda(size === 'small' ? 4 : size === 'medium' ? 5 : 12)
    case 'week':
      return calWeek(size === 'medium' ? 3 : 8)
    case 'day':
      return calDay(size === 'small' ? 1 : 2)
    case 'month':
      return CAL_MONTH
  }
}

/** The calendar preset of `view`: every size class, the lock-screen ones drawing the next event. */
export function calendarPresetDesign(
  id: string,
  name: string,
  options: WidgetCalendarOptions,
): WidgetDesign {
  const view = options.view ?? 'agenda'
  return {
    version: 2,
    id,
    name,
    families: [
      'small',
      'medium',
      'large',
      'accessoryRectangular',
      'accessoryCircular',
      'accessoryInline',
    ],
    sources: [{ key: 'cal', kind: 'calendar', calendar: options }],
    style: { icon: 'calendar' },
    sizes: {
      small: calendarTree(view, 'small'),
      medium: calendarTree(view, 'medium'),
      large: calendarTree(view, 'large'),
      accessoryRectangular: CAL_RECTANGULAR,
      accessoryCircular: CAL_CIRCULAR,
      accessoryInline: CAL_INLINE,
    },
    tap: 'open-app',
  }
}

// ── The served presets ───────────────────────────────────────────────────────

/** The English and Italian names of a preset; another locale reads English. */
export interface WidgetPresetName {
  readonly en: string
  readonly it: string
}

export interface WidgetPresetEntry {
  readonly presetId: string
  readonly name: WidgetPresetName
  /** The design with its placeholder name; the hub stamps the localized name and `presetId`. */
  readonly design: WidgetDesign
}

const preset = (
  presetId: string,
  name: WidgetPresetName,
  design: Omit<WidgetDesign, 'version' | 'id' | 'name' | 'presetId'>,
): WidgetPresetEntry => ({
  presetId,
  name,
  design: { version: 2, id: `preset-${presetId}`, name: name.en, presetId, ...design },
})

const FIXTURE_SOURCES = {
  state: { key: 'main', kind: 'device', deviceId: 0, cap: 'lock' },
  value: {
    key: 'main',
    kind: 'device',
    deviceId: 0,
    path: 'temperature',
    format: { unit: '°C', precision: 1 },
  },
} as const satisfies Record<string, WidgetSource>

export const WIDGET_PRESETS: readonly WidgetPresetEntry[] = [
  preset(
    'device-state',
    { en: 'Device state', it: 'Stato dispositivo' },
    {
      families: ['small', 'accessoryCircular', 'accessoryRectangular', 'accessoryInline'],
      sources: [FIXTURE_SOURCES.state],
      style: { category: 'lock', icon: 'lock' },
      sizes: DEVICE_STATE,
      tap: 'primary-action',
    },
  ),
  preset(
    'value',
    { en: 'Value', it: 'Valore' },
    {
      families: ['small', 'accessoryCircular', 'accessoryRectangular', 'accessoryInline'],
      sources: [FIXTURE_SOURCES.value],
      style: { category: 'climate', icon: 'thermometer' },
      sizes: VALUE,
      tap: 'open-device',
    },
  ),
  preset(
    'gauge',
    { en: 'Gauge', it: 'Indicatore' },
    {
      families: ['small', 'accessoryCircular'],
      sources: [
        {
          key: 'main',
          kind: 'device',
          deviceId: 0,
          path: 'level',
          format: { precision: 0 },
          range: { min: { kind: 'fixed', value: 0 }, max: { kind: 'source', key: 'cap' } },
        },
        { key: 'cap', kind: 'device', deviceId: 0, path: 'capacity' },
      ],
      style: { category: 'sensor-measurement', icon: 'droplet' },
      sizes: GAUGE,
      tap: 'open-device',
    },
  ),
  preset(
    'camera-snapshot',
    { en: 'Camera', it: 'Telecamera' },
    {
      families: ['small', 'medium'],
      sources: [{ key: 'cam', kind: 'camera', deviceId: 0 }],
      style: { icon: 'camera' },
      sizes: CAMERA,
      tap: 'open-camera-live',
    },
  ),
  preset(
    'multi',
    { en: 'Several values', it: 'Più valori' },
    {
      families: ['small', 'medium'],
      sources: [
        { key: 'a', kind: 'device', deviceId: 0, cap: 'lock', label: 'Door' },
        {
          key: 'b',
          kind: 'device',
          deviceId: 0,
          path: 'temperature',
          label: 'Living',
          format: { unit: '°C', precision: 1 },
        },
        { key: 'c', kind: 'device', deviceId: 0, path: 'humidity', label: 'Humidity' },
      ],
      style: { icon: 'house' },
      sizes: multiTrees(['a', 'b', 'c']),
      tap: 'open-app',
    },
  ),
  preset(
    'running',
    { en: 'Running appliances', it: 'Elettrodomestici in funzione' },
    {
      families: ['medium'],
      sources: [{ key: 'run', kind: 'running', limit: 3 }],
      style: { icon: 'washing-machine' },
      sizes: RUNNING,
      tap: 'open-app',
    },
  ),
  preset(
    'device-tiles',
    { en: 'Favourites', it: 'Preferiti' },
    {
      families: ['medium'],
      sources: [{ key: 't', kind: 'device-tiles', deviceIds: [], limit: 3 }],
      style: { icon: 'star' },
      sizes: TILES,
      tap: 'open-app',
    },
  ),
  preset(
    'node-metric',
    { en: 'Node metric', it: 'Metrica del nodo' },
    {
      families: ['medium'],
      sources: [
        { key: 'cpu', kind: 'node-metric', metric: 'cpu', format: { unit: '%', precision: 0 } },
      ],
      style: { icon: 'cpu' },
      sizes: METRIC_VALUE,
      tap: 'open-app',
    },
  ),
  preset(
    'pipeline',
    { en: 'Pipeline metric', it: 'Metrica della pipeline' },
    {
      families: ['medium'],
      sources: [{ key: 'cpu', kind: 'pipeline', metric: 'fps', format: { precision: 0 } }],
      style: { icon: 'activity' },
      sizes: METRIC_VALUE,
      tap: 'open-app',
    },
  ),
  ...(
    [
      ['agenda', { en: 'Calendar agenda', it: 'Calendario: agenda' }],
      ['week', { en: 'Calendar week', it: 'Calendario: settimana' }],
      ['day', { en: 'Calendar day', it: 'Calendario: giorno' }],
      ['month', { en: 'Calendar month', it: 'Calendario: mese' }],
    ] as const
  ).map(([view, name]): WidgetPresetEntry => {
    const presetId = `calendar-${view}`
    return {
      presetId,
      name,
      design: {
        ...calendarPresetDesign(`preset-${presetId}`, name.en, {
          view,
          firstWeekday: 'auto',
          weekNumbers: false,
          palette: 'calendar',
        }),
        presetId,
      },
    }
  }),
]

/** Whether a preset reads a cluster source: only an administrator is offered it. */
export function widgetPresetIsAdminOnly(entry: WidgetPresetEntry): boolean {
  return entry.design.sources.some((source) =>
    WIDGET_ADMIN_SOURCE_KINDS.some((kind) => kind === source.kind),
  )
}

/**
 * The presets a caller is offered, each a v2 design stamped with its `presetId` and the name in
 * the caller's language (the English name when the language has none). The administrator-only ones
 * are left out for anyone else.
 */
export function widgetPresetsFor(options: {
  readonly locale: string | undefined
  readonly isAdmin: boolean
}): WidgetDesign[] {
  return WIDGET_PRESETS.filter((entry) => options.isAdmin || !widgetPresetIsAdminOnly(entry)).map(
    (entry) => ({
      ...entry.design,
      name: options.locale === 'it' ? entry.name.it : entry.name.en,
    }),
  )
}
