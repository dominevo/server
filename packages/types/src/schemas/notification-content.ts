/**
 * The content of a notification (planning#1502): the middle area of an expanded push that an addon
 * describes as a tree of drawing primitives plus the data it was FROZEN with when the notification
 * was made. The phone reads it from `content/<dlv>` and draws it; it never reads a live source.
 *
 * It has its own vocabulary: the layout and text nodes of the widget designs, plus `divider` and a
 * `list` that is `divided`. Nothing that taps (a button, controls, a link), nothing that needs a
 * live source (a value, a gauge, a sparkline, a device tile, a timeline) and no image. The widget
 * designs do not accept the two additions, and their renderer version does not count these.
 *
 * The card (surface, corners, clipping) is the host's, the same for every app: the root node draws
 * no fill, outline, shape or background.
 *
 * The tree only draws. What the person ANSWERS is a typed block beside it, `ask`
 * (`notification-ask.ts`, planning#1504), drawn from content renderer 2 on. `summary` is the one
 * line the opened notification shows in place of its body.
 */
import { z } from 'zod'
import {
  judgeNotificationAsk,
  NOTIFICATION_ASK_SINCE,
  type NotificationAsk,
  NotificationAskSchema,
} from './notification-ask.js'
import {
  WIDGET_MAX_DEPTH,
  WIDGET_MAX_GRID_COLS,
  WIDGET_MAX_LIST_LIMIT,
  WIDGET_MAX_NODES,
  WIDGET_PRIORITY_MAX,
  WIDGET_TEXT_WIDTH_MAX,
  type WidgetAlign,
  WidgetAlignSchema,
  type WidgetAxis,
  WidgetAxisSchema,
  type WidgetRowSlot,
  WidgetRowSlotSchema,
  type WidgetShape,
  WidgetShapeSchema,
  type WidgetSize,
  WidgetSizeSchema,
  type WidgetSpace,
  WidgetSpaceSchema,
  type WidgetTextAlign,
  WidgetTextAlignSchema,
  type WidgetWeight,
  WidgetWeightSchema,
} from './widget-design.js'

/** The version of the `content/<dlv>` answer. */
export const NOTIFICATION_CONTENT_VERSION = 1
/**
 * The newest CONTENT renderer the hub writes for. It counts content renderers, not widget ones:
 * renderer 1 draws every node of this file, `divider` and `divided` included; renderer 2 also
 * draws the answer block. A content names 2 only when it carries a block.
 */
export const NOTIFICATION_CONTENT_RENDERER_VERSION = 2
/** The whole answer, as JSON bytes. The hub refuses a larger one when the notification is made. */
export const NOTIFICATION_CONTENT_MAX_BYTES = 64 * 1024
/** The rows one `paged` list may hold, over all its pages. */
export const NOTIFICATION_CONTENT_PAGED_MAX_ROWS = 200
/** The head a design binds its own name and icon under: no record or collection may take it. */
export const NOTIFICATION_CONTENT_RESERVED_HEAD = 'design'
/** How deep an `items` field nests. */
export const NOTIFICATION_CONTENT_ITEMS_MAX_DEPTH = 4

/** The palette words a content may name: the inks that need no source and no design style. */
export const NOTIFICATION_CONTENT_INKS = [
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
] as const
export const NotificationContentInkSchema = z.enum(NOTIFICATION_CONTENT_INKS)
export type NotificationContentInk = z.infer<typeof NotificationContentInkSchema>

/** The node kinds a content draws, each with the first content renderer that draws it. */
export const NOTIFICATION_CONTENT_NODE_SINCE = {
  row: 1,
  column: 1,
  grid: 1,
  list: 1,
  spacer: 1,
  divider: 1,
  text: 1,
  icon: 1,
  swatch: 1,
} as const

/** Kinds refused because a tap has nowhere to land in a notification (an image: first version). */
const INTERACTIVE_KINDS: ReadonlySet<string> = new Set(['button', 'controls', 'link', 'image'])
/** Kinds refused because they draw from a live source the content does not have. */
const SOURCE_KINDS: ReadonlySet<string> = new Set([
  'value',
  'gauge',
  'sparkline',
  'device-tile',
  'timeline',
])
/** What the root may not carry: the card is drawn by the host. */
const ROOT_BOX_PROPS = ['fill', 'fillBind', 'fillIf', 'outline', 'shape', 'background'] as const
const FIELD_TYPES: ReadonlySet<string> = new Set([
  'text',
  'number',
  'flag',
  'ink',
  'color',
  'items',
])

// ── Nodes ────────────────────────────────────────────────────────────────────

interface ContentNodeBase {
  priority?: number | undefined
  keep?: true | undefined
  slot?: WidgetRowSlot | undefined
}

interface ContentBoxProps extends ContentNodeBase {
  pad?: WidgetSpace | undefined
  fill?: NotificationContentInk | undefined
  fillBind?: string | undefined
  soft?: boolean | undefined
  outline?: NotificationContentInk | undefined
  shape?: WidgetShape | undefined
  grow?: boolean | undefined
  stretch?: boolean | undefined
  fillIf?: string | undefined
  dimUnless?: string | undefined
  showIf?: string | undefined
}

export type NotificationContentRowNode = ContentBoxProps & {
  kind: 'row'
  children: NotificationContentNode[]
  space?: WidgetSpace | undefined
  align?: WidgetAlign | undefined
}
export type NotificationContentColumnNode = ContentBoxProps & {
  kind: 'column'
  children: NotificationContentNode[]
  space?: WidgetSpace | undefined
  align?: WidgetAlign | undefined
}
export type NotificationContentGridNode = ContentBoxProps & {
  kind: 'grid'
  cols: number
  children: NotificationContentNode[]
  space?: WidgetSpace | undefined
}
export type NotificationContentListNode = ContentBoxProps & {
  kind: 'list'
  of: string
  axis?: WidgetAxis | undefined
  space?: WidgetSpace | undefined
  /** The most rows drawn; with `paged`, the rows of one page (see there for what fits). */
  limit: number
  cols?: number | undefined
  even?: boolean | undefined
  /** A line between the shown items, none at the ends. */
  divided?: true | undefined
  /**
   * `limit` is the rows of a PAGE: a renderer that knows the word draws a pager below when there are
   * more, over rows already here (planning#1550). An older one draws `limit - 1` rows and `overflow`.
   *
   * A page has to fit the notification's height: 16 one-line rows, or 10 or more two-line rows, do
   * not fit on the phone, which then draws the list without pages and with `overflow`. Use up to 6,
   * or 4 and 4 for two lists.
   */
  paged?: true | undefined
  item: NotificationContentNode
  overflow?: NotificationContentNode | undefined
  empty?: NotificationContentNode | undefined
}
export interface NotificationContentSpacerNode extends ContentNodeBase {
  kind: 'spacer'
}
/** A line across the container's cross axis. */
export interface NotificationContentDividerNode extends ContentNodeBase {
  kind: 'divider'
}
export interface NotificationContentTextNode extends ContentNodeBase {
  kind: 'text'
  text?: string | undefined
  bind?: string | undefined
  size?: WidgetSize | undefined
  weight?: WidgetWeight | undefined
  ink?: NotificationContentInk | undefined
  inkBind?: string | undefined
  lines?: number | undefined
  shrink?: boolean | undefined
  grow?: boolean | undefined
  align?: WidgetTextAlign | undefined
  width?: number | undefined
}
export interface NotificationContentIconNode extends ContentNodeBase {
  kind: 'icon'
  key?: string | undefined
  bind?: string | undefined
  size?: WidgetSize | undefined
  ink?: NotificationContentInk | undefined
}
export interface NotificationContentSwatchNode extends ContentNodeBase {
  kind: 'swatch'
  ink?: NotificationContentInk | undefined
  size?: WidgetSize | undefined
}

export type NotificationContentNode =
  | NotificationContentRowNode
  | NotificationContentColumnNode
  | NotificationContentGridNode
  | NotificationContentListNode
  | NotificationContentSpacerNode
  | NotificationContentDividerNode
  | NotificationContentTextNode
  | NotificationContentIconNode
  | NotificationContentSwatchNode

const BindSchema = z.string().min(1).max(128)

const nodeBase = {
  priority: z.number().int().min(0).max(WIDGET_PRIORITY_MAX).optional(),
  keep: z.literal(true).optional(),
  slot: WidgetRowSlotSchema.optional(),
}

const boxShape = {
  ...nodeBase,
  pad: WidgetSpaceSchema.optional(),
  fill: NotificationContentInkSchema.optional(),
  fillBind: BindSchema.optional(),
  soft: z.boolean().optional(),
  outline: NotificationContentInkSchema.optional(),
  shape: WidgetShapeSchema.optional(),
  grow: z.boolean().optional(),
  stretch: z.boolean().optional(),
  fillIf: BindSchema.optional(),
  dimUnless: BindSchema.optional(),
  showIf: BindSchema.optional(),
}

/** Every node is strict: a word this vocabulary does not have is refused, never dropped unseen. */
export const NotificationContentNodeSchema: z.ZodType<NotificationContentNode> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('row'),
      children: z.array(NotificationContentNodeSchema),
      space: WidgetSpaceSchema.optional(),
      align: WidgetAlignSchema.optional(),
      ...boxShape,
    }),
    z.strictObject({
      kind: z.literal('column'),
      children: z.array(NotificationContentNodeSchema),
      space: WidgetSpaceSchema.optional(),
      align: WidgetAlignSchema.optional(),
      ...boxShape,
    }),
    z.strictObject({
      kind: z.literal('grid'),
      cols: z.number().int().min(1).max(WIDGET_MAX_GRID_COLS),
      children: z.array(NotificationContentNodeSchema),
      space: WidgetSpaceSchema.optional(),
      ...boxShape,
    }),
    z.strictObject({
      kind: z.literal('list'),
      of: BindSchema,
      axis: WidgetAxisSchema.optional(),
      space: WidgetSpaceSchema.optional(),
      limit: z.number().int().min(1).max(WIDGET_MAX_LIST_LIMIT),
      cols: z.number().int().min(1).max(WIDGET_MAX_GRID_COLS).optional(),
      even: z.boolean().optional(),
      divided: z.literal(true).optional(),
      paged: z.literal(true).optional(),
      item: NotificationContentNodeSchema,
      overflow: NotificationContentNodeSchema.optional(),
      empty: NotificationContentNodeSchema.optional(),
      ...boxShape,
    }),
    z.strictObject({ kind: z.literal('spacer'), ...nodeBase }),
    z.strictObject({ kind: z.literal('divider'), ...nodeBase }),
    z.strictObject({
      kind: z.literal('text'),
      ...nodeBase,
      text: z.string().max(80).optional(),
      bind: BindSchema.optional(),
      size: WidgetSizeSchema.optional(),
      weight: WidgetWeightSchema.optional(),
      ink: NotificationContentInkSchema.optional(),
      inkBind: BindSchema.optional(),
      lines: z.number().int().min(1).max(4).optional(),
      shrink: z.boolean().optional(),
      grow: z.boolean().optional(),
      align: WidgetTextAlignSchema.optional(),
      width: z.number().int().min(1).max(WIDGET_TEXT_WIDTH_MAX).optional(),
    }),
    z.strictObject({
      kind: z.literal('icon'),
      ...nodeBase,
      key: z.string().min(1).max(64).optional(),
      bind: BindSchema.optional(),
      size: WidgetSizeSchema.optional(),
      ink: NotificationContentInkSchema.optional(),
    }),
    z.strictObject({
      kind: z.literal('swatch'),
      ...nodeBase,
      ink: NotificationContentInkSchema.optional(),
      size: WidgetSizeSchema.optional(),
    }),
  ]),
)

// ── Data ─────────────────────────────────────────────────────────────────────

/** One frozen value. A time is a `text` ready to show, with its epoch ms as a `number` beside it. */
export type NotificationContentField =
  | { t: 'text'; v: string }
  | { t: 'number'; v: number }
  | { t: 'flag'; v: boolean }
  | { t: 'ink'; v: NotificationContentInk }
  | { t: 'color'; v: string }
  | { t: 'items'; v: Record<string, NotificationContentField>[] }

const FieldNameSchema = z.string().min(1).max(64)

export const NotificationContentFieldSchema: z.ZodType<NotificationContentField> = z.lazy(() =>
  z.discriminatedUnion('t', [
    z.strictObject({ t: z.literal('text'), v: z.string() }),
    z.strictObject({ t: z.literal('number'), v: z.number() }),
    z.strictObject({ t: z.literal('flag'), v: z.boolean() }),
    z.strictObject({ t: z.literal('ink'), v: NotificationContentInkSchema }),
    z.strictObject({ t: z.literal('color'), v: z.string().regex(/^#[0-9a-fA-F]{6}$/) }),
    z.strictObject({ t: z.literal('items'), v: z.array(NotificationContentItemSchema) }),
  ]),
)
const NotificationContentItemSchema = z.record(FieldNameSchema, NotificationContentFieldSchema)

export const NotificationContentDataSchema = z.strictObject({
  /** `<head>` to its fields: a tree binds `<head>.<field>`. */
  records: z.record(FieldNameSchema, NotificationContentItemSchema),
  /** `<head>.<name>` to its rows: a `list` names it in `of` and binds `$.<field>` in its item. */
  collections: z.record(
    z
      .string()
      .min(3)
      .max(128)
      .regex(/^[^.]+\.[^.]+$/),
    z.array(NotificationContentItemSchema),
  ),
})
export type NotificationContentData = z.infer<typeof NotificationContentDataSchema>

/** The most characters of a content's {@link NotificationContentSummarySchema}. */
export const NOTIFICATION_CONTENT_SUMMARY_MAX = 200

/**
 * One line the OPENED notification shows under its title in place of the body, when the content
 * says the rest of it already (a question the closed body also asks). The closed notification
 * keeps its body, and a renderer that does not know the field shows the body in both.
 */
export const NotificationContentSummarySchema = z
  .string()
  .max(NOTIFICATION_CONTENT_SUMMARY_MAX)
  .refine((value) => value.trim().length > 0, { message: 'blank' })

/** What an addon hands the hub with its notification: the tree, the data it binds, the questions. */
export const NotificationContentDraftSchema = z.strictObject({
  tree: NotificationContentNodeSchema,
  data: NotificationContentDataSchema,
  ask: NotificationAskSchema.optional(),
  summary: NotificationContentSummarySchema.optional(),
})
export type NotificationContentDraft = z.infer<typeof NotificationContentDraftSchema>

/** The answer of `GET content/<dlv>`: the draft, frozen, with the versions the phone checks first. */
export const NotificationContentSchema = z
  .strictObject({
    v: z.literal(NOTIFICATION_CONTENT_VERSION),
    minRenderer: z.number().int().min(1).max(NOTIFICATION_CONTENT_RENDERER_VERSION),
    tree: NotificationContentNodeSchema,
    data: NotificationContentDataSchema,
    ask: NotificationAskSchema.optional(),
    summary: NotificationContentSummarySchema.optional(),
  })
  // An older renderer ignores a key it does not know: it would draw the tree without the questions.
  .refine((content) => content.ask === undefined || content.minRenderer >= NOTIFICATION_ASK_SINCE, {
    path: ['minRenderer'],
    message: 'a content with an answer block needs the renderer that draws it',
  })
export type NotificationContent = z.infer<typeof NotificationContentSchema>

// ── Validation ───────────────────────────────────────────────────────────────

/** Why a content is refused. Each is a log word; the phone names the same reasons. */
export const NOTIFICATION_CONTENT_REFUSALS = [
  'bad-shape',
  'interactive-node',
  'needs-source',
  'unsupported-node',
  'tree-too-large',
  'root-box',
  'unknown-field-type',
  'bad-field',
  'reserved-head',
  'bad-ask',
  /** A sender's `blocks` name a kind this hub does not draw. */
  'unknown-block',
  'too-large',
] as const
export const NotificationContentRefusalSchema = z.enum(NOTIFICATION_CONTENT_REFUSALS)
export type NotificationContentRefusal = z.infer<typeof NotificationContentRefusalSchema>

declare const judgedContent: unique symbol
/**
 * A content {@link judgeNotificationContent} answered. The mark exists only for the compiler and
 * only the judge makes it, so a literal that merely has the shape cannot be stored as one. It says
 * nothing at run time: a value read back from a store is bounded again where it is read.
 */
export type JudgedNotificationContent = NotificationContent & {
  readonly [judgedContent]: true
}

export type NotificationContentVerdict =
  | {
      readonly ok: true
      readonly content: JudgedNotificationContent
      /** The answer exactly as it is stored and served. */
      readonly json: string
    }
  | {
      readonly ok: false
      readonly reason: NotificationContentRefusal
      /** Where it was found (a path or a word), never a value of the content. */
      readonly detail?: string
    }

/** What the judge refuses with: a word, and where. */
export interface NotificationContentRefused {
  readonly reason: NotificationContentRefusal
  readonly detail?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The most values a draft may hold. A value costs at least two bytes of JSON (itself and a
 * separator), so a draft with more cannot fit {@link NOTIFICATION_CONTENT_MAX_BYTES}: the bound
 * refuses nothing the size check would have taken.
 */
export const NOTIFICATION_CONTENT_DRAFT_MAX_VALUES = NOTIFICATION_CONTENT_MAX_BYTES / 2
/** How deep a draft may nest, counted over every object and array of it. */
export const NOTIFICATION_CONTENT_DRAFT_MAX_DEPTH = 64

/** Keys that reach the prototype of an object built from them: refused by name, never dropped. */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

/** A plain object: made by a literal, a JSON or a msgpack decode, or with no prototype at all. */
function isPlainObject(value: object): value is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** The budget of {@link boundNotificationDraft}. */
interface DraftLimits {
  readonly characters: number
  readonly values: number
}

/**
 * Bound an untrusted draft BEFORE anything reads it whole. One walk with a budget of values,
 * characters (strings and keys) and depth, which stops at the first thing over. A string or an
 * array is judged by its length before it is read, and an object that is not plain (a typed
 * array, a buffer, a map, a date) is refused before a key of it is walked.
 *
 * The cost is NOT constant: the keys of one plain object are listed before the budget can stop the
 * walk, so it is linear in the width of the widest object, and that width is bounded only by the
 * frame the transport delivered the draft in. Nothing here grows faster than the draft itself.
 */
export function boundNotificationDraft(
  draft: unknown,
  most: DraftLimits = {
    characters: NOTIFICATION_CONTENT_MAX_BYTES,
    values: NOTIFICATION_CONTENT_DRAFT_MAX_VALUES,
  },
): NotificationContentRefused | null {
  const over = (word: string): NotificationContentRefused => ({
    reason: 'too-large',
    detail: `draft budget: ${word}`,
  })
  let values = 0
  let characters = 0
  const pending: [unknown, number][] = [[draft, 0]]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [value, depth] = next
    values += 1
    if (values > most.values) return over('values')
    if (typeof value === 'string') {
      characters += value.length
      if (characters > most.characters) return over('characters')
      continue
    }
    if (typeof value !== 'object' || value === null) continue
    if (depth >= NOTIFICATION_CONTENT_DRAFT_MAX_DEPTH) return over('depth')
    if (Array.isArray(value)) {
      if (values + value.length > most.values) return over('values')
      for (const held of value) pending.push([held, depth + 1])
      continue
    }
    if (!isPlainObject(value)) return { reason: 'bad-shape', detail: 'not a plain object' }
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue
      if (FORBIDDEN_KEYS.has(key)) return { reason: 'bad-shape', detail: `forbidden key ${key}` }
      characters += key.length
      if (characters > most.characters) return over('characters')
      if (values + pending.length >= most.values) return over('values')
      pending.push([value[key], depth + 1])
    }
  }
  return null
}

/** The nodes a raw node holds directly, with the path each sits at. */
function rawChildren(node: Record<string, unknown>, path: string): readonly [unknown, string][] {
  const children = node['children']
  const held: [unknown, string][] = Array.isArray(children)
    ? children.map((child, i): [unknown, string] => [child, `${path}.children[${i}]`])
    : []
  for (const key of ['item', 'overflow', 'empty', 'center', 'child'] as const) {
    if (node[key] !== undefined) held.push([node[key], `${path}.${key}`])
  }
  return held
}

/** The first thing in the raw tree that names a refusal of its own; `null` leaves it to the schema. */
function auditTree(root: unknown): NotificationContentRefused | null {
  if (isRecord(root)) {
    const drawn = ROOT_BOX_PROPS.find((prop) => root[prop] !== undefined)
    if (drawn !== undefined) return { reason: 'root-box', detail: drawn }
  }
  let nodes = 0
  const walk = (node: unknown, depth: number, path: string): NotificationContentRefused | null => {
    if (!isRecord(node)) return null
    nodes += 1
    if (depth > WIDGET_MAX_DEPTH) return { reason: 'tree-too-large', detail: `depth at ${path}` }
    if (nodes > WIDGET_MAX_NODES) return { reason: 'tree-too-large', detail: 'nodes' }
    const kind = node['kind']
    if (typeof kind === 'string') {
      if (INTERACTIVE_KINDS.has(kind) || node['linkBind'] !== undefined) {
        return { reason: 'interactive-node', detail: `${kind} at ${path}` }
      }
      if (SOURCE_KINDS.has(kind)) return { reason: 'needs-source', detail: `${kind} at ${path}` }
      if (!Object.hasOwn(NOTIFICATION_CONTENT_NODE_SINCE, kind)) {
        return { reason: 'unsupported-node', detail: `${path}.kind` }
      }
    }
    const limit = node['limit']
    if (kind === 'list' && typeof limit === 'number' && limit > WIDGET_MAX_LIST_LIMIT) {
      return { reason: 'tree-too-large', detail: `list limit at ${path}` }
    }
    const cols = node['cols']
    if (typeof cols === 'number' && cols > WIDGET_MAX_GRID_COLS) {
      return { reason: 'tree-too-large', detail: `cols at ${path}` }
    }
    for (const [child, at] of rawChildren(node, path)) {
      const found = walk(child, depth + 1, at)
      if (found !== null) return found
    }
    return null
  }
  return walk(root, 1, 'tree')
}

/** The first field of the raw data that names a refusal of its own. */
function auditData(data: unknown): NotificationContentRefused | null {
  if (!isRecord(data)) return null
  const field = (
    value: unknown,
    depth: number,
    path: string,
  ): NotificationContentRefused | null => {
    if (!isRecord(value)) return null
    const type = value['t']
    if (typeof type === 'string' && !FIELD_TYPES.has(type)) {
      return { reason: 'unknown-field-type', detail: path }
    }
    if (type !== 'items' || !Array.isArray(value['v'])) return null
    if (depth >= NOTIFICATION_CONTENT_ITEMS_MAX_DEPTH) return { reason: 'bad-field', detail: path }
    for (const [i, row] of value['v'].entries()) {
      const found = item(row, depth + 1, `${path}[${i}]`)
      if (found !== null) return found
    }
    return null
  }
  const item = (row: unknown, depth: number, path: string): NotificationContentRefused | null => {
    if (!isRecord(row)) return null
    for (const [name, value] of Object.entries(row)) {
      const found = field(value, depth, `${path}.${name}`)
      if (found !== null) return found
    }
    return null
  }
  const records = data['records']
  if (isRecord(records)) {
    for (const [head, row] of Object.entries(records)) {
      if (head === NOTIFICATION_CONTENT_RESERVED_HEAD) {
        return { reason: 'reserved-head', detail: 'records' }
      }
      const found = item(row, 0, `records.${head}`)
      if (found !== null) return found
    }
  }
  const collections = data['collections']
  if (isRecord(collections)) {
    for (const [key, rows] of Object.entries(collections)) {
      if (key.split('.')[0] === NOTIFICATION_CONTENT_RESERVED_HEAD) {
        return { reason: 'reserved-head', detail: 'collections' }
      }
      if (!Array.isArray(rows)) continue
      for (const [i, row] of rows.entries()) {
        const found = item(row, 0, `collections.${key}[${i}]`)
        if (found !== null) return found
      }
    }
  }
  return null
}

function nodesOf(node: NotificationContentNode): readonly NotificationContentNode[] {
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
    default:
      return []
  }
}

/** The rows a list outside every item draws, looked up as the renderer does: a record's field, then a collection. */
function rowCountOf(of: string, data: NotificationContentData): number {
  const [head = '', name = ''] = of.split('.')
  const held = data.records[head]?.[name]
  return held?.t === 'items' ? held.v.length : (data.collections[of]?.length ?? 0)
}

/** Why one `paged` list cannot turn pages, or null. */
function refusePagedList(
  list: NotificationContentListNode,
  nested: boolean,
  path: string,
  data: NotificationContentData,
): NotificationContentRefused | null {
  const shape = (word: string): NotificationContentRefused => ({
    reason: 'bad-shape',
    detail: `paged list ${word} at ${path}`,
  })
  if (nested) return shape('inside a list')
  if (list.axis === 'row') return shape('on a horizontal axis')
  if ((list.cols ?? 1) > 1) return shape('with columns')
  // The pager counts rows: a row that may not be drawn would make "1-4 of 9" untrue.
  const { item } = list
  if ('showIf' in item && item.showIf !== undefined) return shape('with a conditional item')
  const rows = rowCountOf(list.of, data)
  if (rows > NOTIFICATION_CONTENT_PAGED_MAX_ROWS) {
    return { reason: 'too-large', detail: `paged list of ${rows} rows at ${path}` }
  }
  // A renderer without the pager cuts the rows: it needs the mark that says so.
  if (rows > list.limit && list.overflow === undefined) return shape('without overflow')
  return null
}

/** The first `paged` list of the parsed tree that is refused. */
function auditPagedLists(
  node: NotificationContentNode,
  data: NotificationContentData,
  nested = false,
  path = 'tree',
): NotificationContentRefused | null {
  const isList = node.kind === 'list'
  if (isList && node.paged === true) {
    const refused = refusePagedList(node, nested, path, data)
    if (refused !== null) return refused
  }
  for (const [i, child] of nodesOf(node).entries()) {
    const found = auditPagedLists(child, data, nested || isList, `${path}.${node.kind}[${i}]`)
    if (found !== null) return found
  }
  return null
}

/** The oldest content renderer that draws every node of `tree`, and the answer block if there is one. */
export function notificationContentMinRenderer(
  tree: NotificationContentNode,
  ask?: NotificationAsk,
): number {
  const drawn = nodesOf(tree).reduce<number>(
    (min, child) => Math.max(min, notificationContentMinRenderer(child)),
    NOTIFICATION_CONTENT_NODE_SINCE[tree.kind],
  )
  return ask === undefined ? drawn : Math.max(drawn, NOTIFICATION_ASK_SINCE)
}

/** The words a draft may hold at its top. */
const DRAFT_KEYS: ReadonlySet<string> = new Set(['tree', 'data', 'ask', 'summary'])

const pathOf = (issue: z.core.$ZodIssue | undefined): string =>
  issue === undefined ? '' : issue.path.map(String).join('.')

/**
 * THE judge of a notification's content: it takes an untrusted draft at the door a producer hands
 * it in, and answers the validated content (the answer `content/<dlv>` serves) or a typed refusal.
 * The draft is bounded first ({@link boundNotificationDraft}), then audited, parsed and measured. Anything the
 * phone would refuse is refused here, whole, with the reason; the caller logs the refusal and
 * tells its producer. What it returns is what a notification row stores: nothing downstream judges
 * a content again.
 */
export function judgeNotificationContent(draft: unknown): NotificationContentVerdict {
  const bounded = boundNotificationDraft(draft)
  if (bounded !== null) return { ok: false, ...bounded }
  if (!isRecord(draft) || draft['tree'] === undefined || !isRecord(draft['data'])) {
    return { ok: false, reason: 'bad-shape', detail: 'tree and data are required' }
  }
  const audited = auditTree(draft['tree']) ?? auditData(draft['data'])
  if (audited !== null) return { ok: false, ...audited }
  const tree = NotificationContentNodeSchema.safeParse(draft['tree'])
  if (!tree.success) {
    return { ok: false, reason: 'bad-shape', detail: `tree.${pathOf(tree.error.issues[0])}` }
  }
  const data = NotificationContentDataSchema.safeParse(draft['data'])
  if (!data.success) {
    const issue = data.error.issues[0]
    // A record or a row that holds something else than a field is a bad field; the envelope is shape.
    return {
      ok: false,
      reason: issue !== undefined && issue.path.length >= 3 ? 'bad-field' : 'bad-shape',
      detail: `data.${pathOf(issue)}`,
    }
  }
  const paged = auditPagedLists(tree.data, data.data)
  if (paged !== null) return { ok: false, ...paged }
  const extra = Object.keys(draft).find((key) => !DRAFT_KEYS.has(key))
  if (extra !== undefined) return { ok: false, reason: 'bad-shape', detail: extra }
  const asked = draft['ask'] === undefined ? undefined : judgeNotificationAsk(draft['ask'])
  if (asked !== undefined && !asked.ok) {
    return { ok: false, reason: 'bad-ask', detail: asked.detail }
  }
  const ask = asked?.ask
  const summary = NotificationContentSummarySchema.optional().safeParse(draft['summary'])
  if (!summary.success) return { ok: false, reason: 'bad-shape', detail: 'summary' }
  // A content without a block or a summary has no such key at all: its bytes are those of before.
  const content: NotificationContent = {
    v: NOTIFICATION_CONTENT_VERSION,
    minRenderer: notificationContentMinRenderer(tree.data, ask),
    tree: tree.data,
    data: data.data,
    ...(ask === undefined ? {} : { ask }),
    ...(summary.data === undefined ? {} : { summary: summary.data }),
  }
  const json = JSON.stringify(content)
  const bytes = new TextEncoder().encode(json).byteLength
  if (bytes > NOTIFICATION_CONTENT_MAX_BYTES) {
    return { ok: false, reason: 'too-large', detail: `${bytes} bytes` }
  }
  // Type boundary: the one place the judged mark is made, after every check above has passed.
  return { ok: true, content: content as JudgedNotificationContent, json }
}
