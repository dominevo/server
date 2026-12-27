/**
 * `WidgetDesign` v2 (planning#1399): a widget is DATA — sources it reads and one TREE of primitives
 * per size class. There are no templates: the starting points are the preset trees of
 * `widget-presets.ts`. Every size, space and
 * colour is a token or a catalog key; the hub sends no code. A user's list is stored as the
 * `viewer.widgets` account preference namespace (D894), the hub keeps that value opaque, and this
 * schema is the contract the viewer and the dashboard validate against.
 *
 * A bind is a free string, so a trend needs no schema field: `<key>.trend` is the bind path of a
 * source's series over its `trendWindow` (filled by the hub; a sparkline binds it). The shape is the one the
 * native host decodes (`WidgetDesign.swift`, `WidgetTree.swift`): field names and tokens match it.
 *
 * Bounds (depth, nodes, list limit, grid columns) are checked by the hub on write through
 * {@link widgetDesignBoundsViolation}, which answers a typed reason; they are NOT parse failures,
 * so a publish over a bound is refused with its reason rather than with a generic input error.
 */
import { z } from 'zod'
import { PALETTE_ENTRY_IDS } from '../catalogs/palette-entries.js'
import { IconKeySchema } from '../device/icon-catalog.js'
import { TileKindSchema } from '../device/tile/tile-vocabulary.js'

/** The account preference namespace holding a user's `WidgetDesignList`. */
export const WIDGETS_PREFERENCE_NAMESPACE = 'viewer.widgets'

/** One `deviceTiles.readValues` call reads at most this many items; a design never binds more. */
export const WIDGET_VALUE_BATCH_MAX = 32

/** How many sources a design declares. */
export const WIDGET_SOURCES_MAX = WIDGET_VALUE_BATCH_MAX

/** The bounds of a tree; the node past one is a notice on the native side, a refusal on the hub. */
export const WIDGET_MAX_DEPTH = 8
export const WIDGET_MAX_NODES = 64
export const WIDGET_MAX_LIST_LIMIT = 16
export const WIDGET_MAX_GRID_COLS = 7
/** The items a `timeline` lays out (a render bound: the items come from the source). */
export const WIDGET_MAX_TIMELINE_ITEMS = 24
/** The points of a `series` a metric read answers. */
export const WIDGET_SERIES_MAX_POINTS = 48

/**
 * Size classes: generic `s|m|l` (dashboard), iPhone `small|medium|large`, lock screen / watch
 * `accessory*`, and `row` (a list row of a device, planning#1417: always two levels, drawn from
 * semantic slots, see {@link WIDGET_ROW_SLOTS}).
 */
export const WIDGET_SIZE_CLASSES = [
  's',
  'm',
  'l',
  'row',
  'small',
  'medium',
  'large',
  'accessoryCircular',
  'accessoryRectangular',
  'accessoryInline',
  'accessoryCorner',
] as const
export const WidgetSizeClassSchema = z.enum(WIDGET_SIZE_CLASSES)
export type WidgetSizeClass = z.infer<typeof WidgetSizeClassSchema>

/**
 * The version of the widget renderer contract this schema describes. A design the hub serves for a
 * device (`getDeviceDesigns`) names the OLDEST renderer that can draw its headline and its primary
 * control as `minRenderer`; a renderer skips a node it does not know as if it had been dropped for
 * space, so the parts that must show are never in a node newer than that.
 */
export const WIDGET_RENDERER_VERSION = 2

/**
 * The semantic slots of a `row` design (planning#1417). The hub emits slots only: the renderer
 * stacks them on TWO levels by a fixed rule (icon and name with the value and the actions on the
 * first, the state strip on the second), the hub sends no arrangement and no width, and the
 * `value` slot is never dropped. The `state` slot is a `row` of prioritised segments a renderer
 * joins with " · ".
 */
export const WIDGET_ROW_SLOTS = ['icon', 'name', 'state', 'value', 'action'] as const
export const WidgetRowSlotSchema = z.enum(WIDGET_ROW_SLOTS)
export type WidgetRowSlot = z.infer<typeof WidgetRowSlotSchema>

/**
 * What a child of a `row` / `column` / `grid` may carry so a renderer knows what to give up when
 * space runs out. `priority` (an int, LOWER = more important): the renderer drops the HIGHEST
 * number first, and on a tie the one that comes LAST; it never clips, only names ellipsize.
 * `keep`: never dropped. A node with neither is structure (a spacer, a name) and is not dropped
 * either; the hub gives every droppable child one of the two, and a contract vector enforces it.
 * `slot` names the part a `row` design's child is (see {@link WIDGET_ROW_SLOTS}).
 */
export interface WidgetNodeBase {
  priority?: number
  keep?: true
  slot?: WidgetRowSlot
}

/** The most a priority counts (a node count is bounded far below it). */
export const WIDGET_PRIORITY_MAX = 255

export const WIDGET_TAPS = [
  'open-device',
  'open-camera-live',
  'open-app',
  'primary-action',
] as const
export const WidgetTapSchema = z.enum(WIDGET_TAPS)
export type WidgetTap = z.infer<typeof WidgetTapSchema>

// ── Tokens ───────────────────────────────────────────────────────────────────

export const WIDGET_SPACES = ['none', 'xs', 's', 'm', 'l', 'xl'] as const
export const WidgetSpaceSchema = z.enum(WIDGET_SPACES)
export type WidgetSpace = z.infer<typeof WidgetSpaceSchema>

/** `xxs` is the smallest text: the lines inside a dense grid cell (a month day). */
export const WIDGET_SIZES = ['xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', 'display'] as const
export const WidgetSizeSchema = z.enum(WIDGET_SIZES)
export type WidgetSize = z.infer<typeof WidgetSizeSchema>

export const WIDGET_WEIGHTS = ['regular', 'medium', 'semibold'] as const
export const WidgetWeightSchema = z.enum(WIDGET_WEIGHTS)
export type WidgetWeight = z.infer<typeof WidgetWeightSchema>

/** Palette roles plus the three inks that come from the data. */
export const WIDGET_INKS = [
  'foreground',
  'muted',
  'subtle',
  'primary',
  'success',
  'warning',
  'danger',
  'info',
  'live',
  'favourite',
  'onPicture',
  'accent',
  'tone',
  'data',
  /** The ink drawn ON a `tone` / `accent` fill (the item's own contrast ink). */
  'toneOn',
  'accentOn',
] as const
export const WidgetInkSchema = z.enum(WIDGET_INKS)
export type WidgetInk = z.infer<typeof WidgetInkSchema>

/**
 * The semantic palette roles a colour SCALE (a gauge's `scale`) may name: the subset of
 * {@link WIDGET_INKS} that carries a meaning, never a category colour of the tile palette.
 */
export const WIDGET_PALETTE_ROLES = [
  'primary',
  'success',
  'warning',
  'danger',
  'info',
  'live',
] as const satisfies readonly WidgetInk[]
export const WidgetPaletteRoleSchema = z.enum(WIDGET_PALETTE_ROLES)
export type WidgetPaletteRole = z.infer<typeof WidgetPaletteRoleSchema>

export const WIDGET_ALIGNS = ['start', 'center', 'end', 'baseline'] as const
export const WidgetAlignSchema = z.enum(WIDGET_ALIGNS)
export type WidgetAlign = z.infer<typeof WidgetAlignSchema>

/** Where a text sits inside the room it takes (`grow` / `width`); a text has no baseline of its own. */
export const WIDGET_TEXT_ALIGNS = ['start', 'center', 'end'] as const
export const WidgetTextAlignSchema = z.enum(WIDGET_TEXT_ALIGNS)
export type WidgetTextAlign = z.infer<typeof WidgetTextAlignSchema>

/** The most characters a text reserves with `width`. */
export const WIDGET_TEXT_WIDTH_MAX = 12

export const WIDGET_AXES = ['row', 'column'] as const
export const WidgetAxisSchema = z.enum(WIDGET_AXES)
export type WidgetAxis = z.infer<typeof WidgetAxisSchema>

export const WIDGET_SHAPES = ['rect', 'circle', 'capsule'] as const
export const WidgetShapeSchema = z.enum(WIDGET_SHAPES)
export type WidgetShape = z.infer<typeof WidgetShapeSchema>

export const WIDGET_GAUGE_STYLES = ['ring', 'bar', 'full', 'zones'] as const
export const WidgetGaugeStyleSchema = z.enum(WIDGET_GAUGE_STYLES)
export type WidgetGaugeStyle = z.infer<typeof WidgetGaugeStyleSchema>

/** How a gauge colours its fill: a gradient from `from` to `to`, or the colour of the zone the value is in. */
export const WIDGET_SCALE_MODES = ['gradient', 'value'] as const
export const WidgetScaleModeSchema = z.enum(WIDGET_SCALE_MODES)
export type WidgetScaleMode = z.infer<typeof WidgetScaleModeSchema>

export interface WidgetGaugeScale {
  mode: WidgetScaleMode
  from: WidgetPaletteRole
  mid?: WidgetPaletteRole
  to: WidgetPaletteRole
}
export const WidgetGaugeScaleSchema: z.ZodType<WidgetGaugeScale> = z.object({
  mode: WidgetScaleModeSchema,
  from: WidgetPaletteRoleSchema,
  mid: WidgetPaletteRoleSchema.optional(),
  to: WidgetPaletteRoleSchema,
})

export const WIDGET_SPARKLINE_STYLES = ['line', 'area', 'extremes', 'bars'] as const
export const WidgetSparklineStyleSchema = z.enum(WIDGET_SPARKLINE_STYLES)
export type WidgetSparklineStyle = z.infer<typeof WidgetSparklineStyleSchema>

/** Where a design is drawn: the home screen, the lock screen, or the watch. */
export const WIDGET_PLACES = ['home', 'lock', 'watch'] as const
export const WidgetPlaceSchema = z.enum(WIDGET_PLACES)
export type WidgetPlace = z.infer<typeof WidgetPlaceSchema>

/** The window a source's `<key>.trend` series covers. */
export const WIDGET_TREND_WINDOWS = ['15m', '1h', '3h', '24h'] as const
export const WidgetTrendWindowSchema = z.enum(WIDGET_TREND_WINDOWS)
export type WidgetTrendWindow = z.infer<typeof WidgetTrendWindowSchema>

export const WIDGET_BACKGROUNDS = ['surface', 'accent', 'picture', 'none'] as const
export const WidgetBackgroundSchema = z.enum(WIDGET_BACKGROUNDS)
export type WidgetBackground = z.infer<typeof WidgetBackgroundSchema>

/** `calendar.*` takes no `bind`; `device.*` runs / opens the command the `bind` names (data, never the design). */
export const WIDGET_ACTIONS = [
  'calendar.previous',
  'calendar.next',
  'calendar.today',
  'device.run',
  'device.open',
] as const
export const WidgetActionSchema = z.enum(WIDGET_ACTIONS)
export type WidgetAction = z.infer<typeof WidgetActionSchema>

/** A device action acts on a command, so it needs a `bind`; a calendar action takes none. */
export function widgetActionNeedsBind(action: WidgetAction): boolean {
  return action === 'device.run' || action === 'device.open'
}

/** The sizes a `controls` leaf draws at. */
export const WIDGET_CONTROLS_SIZES = ['s', 'm', 'l'] as const
export const WidgetControlsSizeSchema = WidgetSizeSchema.refine(
  (size) => WIDGET_CONTROLS_SIZES.some((allowed) => allowed === size),
  { message: 'a controls leaf is s, m or l' },
)

/**
 * The renderer version each node kind first shipped in. A design's `minRenderer` is the highest of
 * the nodes its headline and primary control need, so an older renderer never meets a node it
 * cannot draw where it matters. EVERY node kind is since 1 today (renderer version 2 added no
 * kind), so every design's `minRenderer` is 1 for now; a kind that ships newer gets its number here.
 */
export const WIDGET_NODE_SINCE = {
  row: 1,
  column: 1,
  grid: 1,
  list: 1,
  spacer: 1,
  text: 1,
  icon: 1,
  value: 1,
  gauge: 1,
  sparkline: 1,
  image: 1,
  'device-tile': 1,
  timeline: 1,
  button: 1,
  controls: 1,
  swatch: 1,
} as const satisfies Readonly<Record<WidgetNode['kind'], 1 | 2>>

/** A bind path: `<sourceKey>.<field>`, `$.<field>` inside a list item, `design.name` / `design.icon`. */
const BindSchema = z.string().min(1).max(128)

// ── Nodes ────────────────────────────────────────────────────────────────────

/** What every container shares. */
interface WidgetBoxProps extends WidgetNodeBase {
  pad?: WidgetSpace
  fill?: WidgetInk
  fillBind?: string
  /** The fill drawn at a quarter strength. */
  soft?: boolean
  outline?: WidgetInk
  shape?: WidgetShape
  /** Takes the remaining space. */
  grow?: boolean
  /** Takes the remaining HEIGHT of the parent, as `grow` takes the width. */
  stretch?: boolean
  /** A flag field: the fill is drawn only while it is true (today's circle). */
  fillIf?: string
  /** A flag field: the node is dimmed while it is false. */
  dimUnless?: string
  /** Meaningful on the ROOT of a size tree only. */
  background?: WidgetBackground
  /** A flag field: the node is drawn only while it is true. */
  showIf?: string
}

export type WidgetRowNode = WidgetBoxProps & {
  kind: 'row'
  children: WidgetNode[]
  space?: WidgetSpace
  align?: WidgetAlign
}
export type WidgetColumnNode = WidgetBoxProps & {
  kind: 'column'
  children: WidgetNode[]
  space?: WidgetSpace
  align?: WidgetAlign
}
export type WidgetGridNode = WidgetBoxProps & {
  kind: 'grid'
  cols: number
  children: WidgetNode[]
  space?: WidgetSpace
}
export type WidgetListNode = WidgetBoxProps & {
  kind: 'list'
  of: string
  axis?: WidgetAxis
  space?: WidgetSpace
  /** Required, at most {@link WIDGET_MAX_LIST_LIMIT}. */
  limit: number
  /** More than 1 lays the items out in that many columns (a grid of cells); default 1. */
  cols?: number
  /** The rows (or cells) share the height. */
  even?: boolean
  item: WidgetNode
  overflow?: WidgetNode
  empty?: WidgetNode
}
export interface WidgetSpacerNode extends WidgetNodeBase {
  kind: 'spacer'
}
export interface WidgetTextNode extends WidgetNodeBase {
  kind: 'text'
  /** A literal, punctuation only. */
  text?: string
  bind?: string
  format?: string
  size?: WidgetSize
  weight?: WidgetWeight
  ink?: WidgetInk
  /** The ink a bound field carries. */
  inkBind?: string
  lines?: number
  shrink?: boolean
  /** Takes the rest of its row and sits at `align` inside it. */
  grow?: boolean
  align?: WidgetTextAlign
  /** A reserved width in characters of the text's own size, 1..{@link WIDGET_TEXT_WIDTH_MAX}. */
  width?: number
}
export interface WidgetIconNode extends WidgetNodeBase {
  kind: 'icon'
  key?: string
  bind?: string
  size?: WidgetSize
  ink?: WidgetInk
}
/**
 * A bound number with an optional unit. A null (unread) value draws nothing: neither the number, the
 * unit, nor the separator a row joins its segments with.
 */
export interface WidgetValueNode extends WidgetNodeBase {
  kind: 'value'
  bind: string
  unit?: string
  size?: WidgetSize
  weight?: WidgetWeight
  ink?: WidgetInk
}
export interface WidgetGaugeNode extends WidgetNodeBase {
  kind: 'gauge'
  bind: string
  style?: WidgetGaugeStyle
  /** A marker at the value on the track. */
  marker?: boolean
  scale?: WidgetGaugeScale
  size?: WidgetSize
  ink?: WidgetInk
  center?: WidgetNode
}
export interface WidgetSparklineNode extends WidgetNodeBase {
  kind: 'sparkline'
  bind: string
  style?: WidgetSparklineStyle
  ink?: WidgetInk
  size?: WidgetSize
}
export interface WidgetImageNode extends WidgetNodeBase {
  kind: 'image'
  bind: string
  fit?: 'fill'
}
export interface WidgetDeviceTileNode extends WidgetNodeBase {
  kind: 'device-tile'
  bind: string
}
export interface WidgetTimelineNode extends WidgetNodeBase {
  kind: 'timeline'
  of: string
  from: string
  to: string
  ticks?: string
  now?: string
  size?: WidgetSize
}
export type WidgetButtonNode = WidgetBoxProps & {
  kind: 'button'
  action: WidgetAction
  /** The item path of a command: required by `device.*`, refused by `calendar.*`. */
  bind?: string
  child: WidgetNode
}
/** The control strip of a device row; `bind` names the item's `controls` field. */
export interface WidgetControlsNode extends WidgetNodeBase {
  kind: 'controls'
  bind: string
  size?: WidgetSize
}
export interface WidgetSwatchNode extends WidgetNodeBase {
  kind: 'swatch'
  ink?: WidgetInk
  size?: WidgetSize
}

export type WidgetNode =
  | WidgetRowNode
  | WidgetColumnNode
  | WidgetGridNode
  | WidgetListNode
  | WidgetSpacerNode
  | WidgetTextNode
  | WidgetIconNode
  | WidgetValueNode
  | WidgetGaugeNode
  | WidgetSparklineNode
  | WidgetImageNode
  | WidgetDeviceTileNode
  | WidgetTimelineNode
  | WidgetButtonNode
  | WidgetControlsNode
  | WidgetSwatchNode

const nodeBase = {
  priority: z.number().int().min(0).max(WIDGET_PRIORITY_MAX).optional(),
  keep: z.literal(true).optional(),
  slot: WidgetRowSlotSchema.optional(),
}

const boxShape = {
  ...nodeBase,
  pad: WidgetSpaceSchema.optional(),
  fill: WidgetInkSchema.optional(),
  fillBind: BindSchema.optional(),
  soft: z.boolean().optional(),
  outline: WidgetInkSchema.optional(),
  shape: WidgetShapeSchema.optional(),
  grow: z.boolean().optional(),
  stretch: z.boolean().optional(),
  fillIf: BindSchema.optional(),
  dimUnless: BindSchema.optional(),
  background: WidgetBackgroundSchema.optional(),
  showIf: BindSchema.optional(),
}

export const WidgetNodeSchema: z.ZodType<WidgetNode> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('row'),
      children: z.array(WidgetNodeSchema),
      space: WidgetSpaceSchema.optional(),
      align: WidgetAlignSchema.optional(),
      ...boxShape,
    }),
    z.object({
      kind: z.literal('column'),
      children: z.array(WidgetNodeSchema),
      space: WidgetSpaceSchema.optional(),
      align: WidgetAlignSchema.optional(),
      ...boxShape,
    }),
    z.object({
      kind: z.literal('grid'),
      cols: z.number().int().min(1),
      children: z.array(WidgetNodeSchema),
      space: WidgetSpaceSchema.optional(),
      ...boxShape,
    }),
    z.object({
      kind: z.literal('list'),
      of: BindSchema,
      axis: WidgetAxisSchema.optional(),
      space: WidgetSpaceSchema.optional(),
      limit: z.number().int().min(1),
      cols: z.number().int().min(1).max(WIDGET_MAX_GRID_COLS).optional(),
      even: z.boolean().optional(),
      item: WidgetNodeSchema,
      overflow: WidgetNodeSchema.optional(),
      empty: WidgetNodeSchema.optional(),
      ...boxShape,
    }),
    z.object({ kind: z.literal('spacer'), ...nodeBase }),
    z.object({
      kind: z.literal('text'),
      ...nodeBase,
      text: z.string().max(80).optional(),
      bind: BindSchema.optional(),
      format: z.string().max(64).optional(),
      size: WidgetSizeSchema.optional(),
      weight: WidgetWeightSchema.optional(),
      ink: WidgetInkSchema.optional(),
      inkBind: BindSchema.optional(),
      lines: z.number().int().min(1).max(4).optional(),
      shrink: z.boolean().optional(),
      grow: z.boolean().optional(),
      align: WidgetTextAlignSchema.optional(),
      width: z.number().int().min(1).max(WIDGET_TEXT_WIDTH_MAX).optional(),
    }),
    z.object({
      kind: z.literal('icon'),
      ...nodeBase,
      key: z.string().min(1).max(64).optional(),
      bind: BindSchema.optional(),
      size: WidgetSizeSchema.optional(),
      ink: WidgetInkSchema.optional(),
    }),
    z.object({
      kind: z.literal('value'),
      ...nodeBase,
      bind: BindSchema,
      unit: BindSchema.optional(),
      size: WidgetSizeSchema.optional(),
      weight: WidgetWeightSchema.optional(),
      ink: WidgetInkSchema.optional(),
    }),
    z.object({
      kind: z.literal('gauge'),
      ...nodeBase,
      bind: BindSchema,
      style: WidgetGaugeStyleSchema.optional(),
      marker: z.boolean().optional(),
      scale: WidgetGaugeScaleSchema.optional(),
      size: WidgetSizeSchema.optional(),
      ink: WidgetInkSchema.optional(),
      center: WidgetNodeSchema.optional(),
    }),
    z.object({
      kind: z.literal('sparkline'),
      ...nodeBase,
      bind: BindSchema,
      style: WidgetSparklineStyleSchema.optional(),
      ink: WidgetInkSchema.optional(),
      size: WidgetSizeSchema.optional(),
    }),
    z.object({
      kind: z.literal('image'),
      ...nodeBase,
      bind: BindSchema,
      fit: z.literal('fill').optional(),
    }),
    z.object({ kind: z.literal('device-tile'), ...nodeBase, bind: BindSchema }),
    z.object({
      kind: z.literal('timeline'),
      ...nodeBase,
      of: BindSchema,
      from: BindSchema,
      to: BindSchema,
      ticks: BindSchema.optional(),
      now: BindSchema.optional(),
      size: WidgetSizeSchema.optional(),
    }),
    z
      .object({
        kind: z.literal('button'),
        action: WidgetActionSchema,
        bind: BindSchema.optional(),
        child: WidgetNodeSchema,
        ...boxShape,
      })
      .refine((node) => widgetActionNeedsBind(node.action) === (node.bind !== undefined), {
        message: 'a device.* button needs a bind, a calendar.* button takes none',
        path: ['bind'],
      }),
    z.object({
      kind: z.literal('controls'),
      ...nodeBase,
      bind: BindSchema,
      size: WidgetControlsSizeSchema.optional(),
    }),
    z.object({
      kind: z.literal('swatch'),
      ...nodeBase,
      ink: WidgetInkSchema.optional(),
      size: WidgetSizeSchema.optional(),
    }),
  ]),
)

// ── Sources ──────────────────────────────────────────────────────────────────

/** The unit and precision a source's numbers are drawn with. */
export const WidgetFormatSchema = z.object({
  unit: z.string().min(1).optional(),
  precision: z.number().int().min(0).max(10).optional(),
})
export type WidgetFormat = z.infer<typeof WidgetFormatSchema>

/** The most zone boundaries a range carries. */
export const WIDGET_RANGE_ZONES_MAX = 8

/**
 * One end of a gauge: a number, the number of another source of the design, or the least / the most
 * the gauge's own value was today (`today` of a `readValues` answer).
 */
export const WidgetRangeEndSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fixed'), value: z.number() }),
  z.object({ kind: z.literal('source'), key: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('today'), of: z.enum(['min', 'max']) }),
])
export type WidgetRangeEnd = z.infer<typeof WidgetRangeEndSchema>

export const WidgetRangeSchema = z.object({
  min: WidgetRangeEndSchema.optional(),
  max: WidgetRangeEndSchema.optional(),
  /** Zone boundaries of a `zones` gauge, in order. */
  zones: z.array(WidgetRangeEndSchema).max(WIDGET_RANGE_ZONES_MAX).optional(),
})
export type WidgetRange = z.infer<typeof WidgetRangeSchema>

/** `cpu` is the mean of the node's last five minutes, as in the cluster summary. */
export const WIDGET_NODE_METRICS = [
  'cpu',
  'memory',
  'load',
  'disk',
  'temperature',
  'nodes-online',
] as const
export const WidgetNodeMetricSchema = z.enum(WIDGET_NODE_METRICS)
export type WidgetNodeMetric = z.infer<typeof WidgetNodeMetricSchema>

export const WIDGET_PIPELINE_METRICS = [
  'fps',
  'queue',
  'latency',
  'active-cameras',
  'dropped',
  'status',
] as const
export const WidgetPipelineMetricSchema = z.enum(WIDGET_PIPELINE_METRICS)
export type WidgetPipelineMetric = z.infer<typeof WidgetPipelineMetricSchema>

/** Source kinds only an administrator reads: their values answer `not-visible` to anyone else. */
export const WIDGET_ADMIN_SOURCE_KINDS = ['node-metric', 'pipeline'] as const

export const WidgetCalendarOptionsSchema = z.object({
  view: z.enum(['agenda', 'day', 'week', 'month']).optional(),
  firstWeekday: z.enum(['auto', 'monday', 'sunday', 'saturday']).optional(),
  weekNumbers: z.boolean().optional(),
  palette: z.enum(['calendar', 'mono']).optional(),
  /** Calendar ids of the hub's calendars; absent or empty = all. */
  hub: z.array(z.string()).max(64).optional(),
  /** Calendar ids of the phone; absent or empty = all. */
  phone: z.array(z.string()).max(64).optional(),
})
export type WidgetCalendarOptions = z.infer<typeof WidgetCalendarOptionsSchema>

const SourceKeySchema = z.string().min(1).max(64)
const DeviceIdSchema = z.number().int().nonnegative()
const SourceLabelSchema = z.string().min(1).max(64)

export const WidgetSourceSchema = z.discriminatedUnion('kind', [
  z.object({
    key: SourceKeySchema,
    kind: z.literal('device'),
    /** Absent = unbound (the viewer omits a zero id); a read answers `no-binding`. */
    deviceId: DeviceIdSchema.optional(),
    cap: z.string().min(1).max(128).optional(),
    path: z.string().min(1).max(256).optional(),
    label: SourceLabelSchema.optional(),
    format: WidgetFormatSchema.optional(),
    range: WidgetRangeSchema.optional(),
    /** The window of `<key>.trend`. */
    trendWindow: WidgetTrendWindowSchema.optional(),
  }),
  z.object({
    key: SourceKeySchema,
    kind: z.literal('node-metric'),
    /** Absent = the whole cluster. */
    nodeId: z.string().min(1).max(128).optional(),
    metric: WidgetNodeMetricSchema,
    label: SourceLabelSchema.optional(),
    format: WidgetFormatSchema.optional(),
    range: WidgetRangeSchema.optional(),
    /** The window of `<key>.trend`. */
    trendWindow: WidgetTrendWindowSchema.optional(),
  }),
  z.object({
    key: SourceKeySchema,
    kind: z.literal('pipeline'),
    metric: WidgetPipelineMetricSchema,
    label: SourceLabelSchema.optional(),
    format: WidgetFormatSchema.optional(),
    range: WidgetRangeSchema.optional(),
    /** The window of `<key>.trend`. */
    trendWindow: WidgetTrendWindowSchema.optional(),
  }),
  z.object({
    key: SourceKeySchema,
    kind: z.literal('camera'),
    deviceId: DeviceIdSchema.optional(),
  }),
  z.object({
    key: SourceKeySchema,
    kind: z.literal('device-tiles'),
    deviceIds: z.array(DeviceIdSchema).max(64),
    limit: z.number().int().min(1).max(64).optional(),
  }),
  z.object({
    key: SourceKeySchema,
    kind: z.literal('running'),
    /** Absent = every running device. */
    deviceIds: z.array(DeviceIdSchema).max(64).optional(),
    limit: z.number().int().min(1).max(64).optional(),
  }),
  z.object({
    key: SourceKeySchema,
    kind: z.literal('calendar'),
    calendar: WidgetCalendarOptionsSchema,
  }),
])
export type WidgetSource = z.infer<typeof WidgetSourceSchema>

// ── The design ───────────────────────────────────────────────────────────────

/** The palette roles the viewer names as an accent (`PaletteRole.swift`), besides a palette entry. */
export const WIDGET_ACCENT_ROLES = [
  'primary',
  'success',
  'warning',
  'danger',
  'info',
  'live',
  'favourite',
] as const

export const WidgetStyleSchema = z.object({
  /** A palette entry or a palette role the `accent` ink takes. */
  colorRole: z.union([z.enum(PALETTE_ENTRY_IDS), z.enum(WIDGET_ACCENT_ROLES)]).optional(),
  category: TileKindSchema.optional(),
  icon: IconKeySchema.optional(),
})
export type WidgetStyle = z.infer<typeof WidgetStyleSchema>

export const WidgetDesignSchema = z
  .object({
    version: z.literal(2),
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(80),
    /** Where the design is drawn. A stored design without it (written before the field) is a home design. */
    place: WidgetPlaceSchema.default('home'),
    /** The size classes offered; each has a tree in `sizes`. */
    families: z.array(WidgetSizeClassSchema).min(1).max(WIDGET_SIZE_CLASSES.length),
    sources: z.array(WidgetSourceSchema).max(WIDGET_SOURCES_MAX),
    style: WidgetStyleSchema.optional(),
    sizes: z.partialRecord(WidgetSizeClassSchema, WidgetNodeSchema),
    tap: WidgetTapSchema,
    /** Set on a preset the hub serves (`deviceTiles.listPresets`); a copy made from it drops it. */
    presetId: z.string().min(1).max(64).optional(),
    /**
     * Set on a design the hub builds for a device: the oldest renderer (1..{@link WIDGET_RENDERER_VERSION})
     * that draws its headline and its primary control. A newer node elsewhere is skipped by an older
     * renderer as if it had been dropped for space.
     */
    minRenderer: z.number().int().min(1).max(WIDGET_RENDERER_VERSION).optional(),
  })
  .superRefine((design, ctx) => {
    for (const [size, tree] of Object.entries(design.sizes)) {
      const both = widgetNodesWithPriorityAndKeep(tree)
      if (both > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['sizes', size],
          message: `${both} node(s) carry both a priority and keep`,
        })
      }
    }
    const keys = new Set<string>()
    for (const [i, source] of design.sources.entries()) {
      if (keys.has(source.key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sources', i, 'key'],
          message: `duplicate source key "${source.key}"`,
        })
      }
      keys.add(source.key)
    }
    for (const [i, source] of design.sources.entries()) {
      if (!('range' in source) || source.range === undefined) continue
      const ends: { bound: WidgetRangeEnd | undefined; path: (string | number)[] }[] = [
        { bound: source.range.min, path: ['min'] },
        { bound: source.range.max, path: ['max'] },
        ...(source.range.zones ?? []).map((bound, z) => ({ bound, path: ['zones', z] })),
      ]
      for (const { bound, path } of ends) {
        if (bound?.kind === 'source' && !keys.has(bound.key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['sources', i, 'range', ...path, 'key'],
            message: `range names the source "${bound.key}", which the design does not declare`,
          })
        }
      }
    }
  })
export type WidgetDesign = z.infer<typeof WidgetDesignSchema>

/** The value of the `viewer.widgets` namespace. */
export const WidgetDesignListSchema = z.object({ designs: z.array(WidgetDesignSchema).max(64) })
export type WidgetDesignList = z.infer<typeof WidgetDesignListSchema>

// ── Bounds ───────────────────────────────────────────────────────────────────

/** Why a design is over the tree bounds. The hub refuses a write with it. */
export const WIDGET_BOUNDS_VIOLATIONS = [
  'too-deep',
  'too-many-nodes',
  'list-limit',
  'grid-cols',
] as const
export const WidgetBoundsViolationSchema = z.enum(WIDGET_BOUNDS_VIOLATIONS)
export type WidgetBoundsViolation = z.infer<typeof WidgetBoundsViolationSchema>

/** The nodes a node holds directly: children, a list's item, overflow and empty, a gauge's centre, a button's child. */
export function widgetNodeChildren(node: WidgetNode): readonly WidgetNode[] {
  switch (node.kind) {
    case 'row':
    case 'column':
    case 'grid':
      return node.children
    case 'list':
      return [
        node.item,
        ...(node.overflow ? [node.overflow] : []),
        ...(node.empty ? [node.empty] : []),
      ]
    case 'gauge':
      return node.center ? [node.center] : []
    case 'button':
      return [node.child]
    default:
      return []
  }
}

/** How many nodes of `tree` carry both `priority` and `keep` (a node is droppable or it is not). */
export function widgetNodesWithPriorityAndKeep(tree: WidgetNode): number {
  const own = tree.priority !== undefined && tree.keep === true ? 1 : 0
  return widgetNodeChildren(tree).reduce(
    (n, child) => n + widgetNodesWithPriorityAndKeep(child),
    own,
  )
}

/**
 * The first bound `tree` is over, else `null`. Depth counts the root as 1 and every nesting
 * (children, list item / overflow / empty, gauge centre, button child) as one more; the node count
 * is per tree.
 */
export function widgetTreeBoundsViolation(tree: WidgetNode): WidgetBoundsViolation | null {
  let nodes = 0
  let found: WidgetBoundsViolation | null = null
  const walk = (node: WidgetNode, depth: number): void => {
    if (found !== null) return
    nodes += 1
    if (depth > WIDGET_MAX_DEPTH) found = 'too-deep'
    else if (nodes > WIDGET_MAX_NODES) found = 'too-many-nodes'
    else if (node.kind === 'list' && node.limit > WIDGET_MAX_LIST_LIMIT) found = 'list-limit'
    else if (node.kind === 'grid' && node.cols > WIDGET_MAX_GRID_COLS) found = 'grid-cols'
    if (found !== null) return
    for (const child of widgetNodeChildren(node)) walk(child, depth + 1)
  }
  walk(tree, 1)
  return found
}

/** The first bound any size tree of `design` is over, else `null`. */
export function widgetDesignBoundsViolation(design: WidgetDesign): WidgetBoundsViolation | null {
  for (const tree of Object.values(design.sizes)) {
    const found = widgetTreeBoundsViolation(tree)
    if (found !== null) return found
  }
  return null
}

/** How many designs the hub-wide library holds. A publish over it is refused `limit`. */
export const WIDGET_LIBRARY_MAX = 200

/**
 * A design a user shared with the system. Importing one makes a COPY in the importer's own
 * `viewer.widgets`: the entry is data only, never a live reference, and its sources are read
 * with the importer's credential like any other design.
 */
export const SharedWidgetDesignSchema = z.object({
  /** The library's own id (server minted); NOT the design's `id`, which is the author's local one. */
  id: z.string().min(1).max(64),
  design: WidgetDesignSchema,
  authorId: z.string().min(1),
  authorName: z.string(),
  /** Epoch ms of the publish (or of the last replace). */
  publishedAt: z.number().int().nonnegative(),
})
export type SharedWidgetDesign = z.infer<typeof SharedWidgetDesignSchema>
