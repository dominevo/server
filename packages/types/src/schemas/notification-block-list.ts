/**
 * The `list` block of a notification (planning#1607): sections of rows, as plain data, and how the
 * hub draws and says it. It names no kind of message.
 *
 * Sections page as ONE list: every item of the paged list is a real row, and the row that opens a
 * section, or a page, also draws the heading above itself. A heading is never an item of its own:
 * the pager counts items, and "1-6 of 9" has to count what the person reads.
 *
 * The item template holds only what the rows of the list use, so a plain list is a plain tree.
 */
import { z } from 'zod'
import type {
  BlockWithin,
  ClosedBlock,
  ClosedRow,
  DrawnBlock,
  NotificationBlockKind,
  SaidRow,
  SaidSection,
} from './notification-block.js'
import {
  addKnown,
  type BlockPages,
  closingFields,
  cutText,
  keepUrgentRows,
  PAGE_POINTS,
  pagedNode,
  rowsLeftOut,
  storedBytes,
  tallestPage,
} from './notification-block-pages.js'
import {
  DRAWN_WIDTH,
  type DrawnWidth,
  drawnTextLines,
  drawnTextWidth,
  NOTIFICATION_TEXT_LINES_MAX,
} from './notification-text-lines.js'
import type {
  NotificationContentField,
  NotificationContentInk,
  NotificationContentNode,
} from './notification-content.js'

/**
 * The most rows, and sections, a list may be SENT with: a bound against abuse, not on what is
 * drawn. What does not fit the drawing is left out from the end and counted.
 */
export const NOTIFICATION_LIST_MAX_ROWS = 5000
/** The longest text a list may be sent with; the drawing holds the lengths below. */
export const NOTIFICATION_LIST_MAX_SENT_TEXT = 2000
/** What is drawn of a section's title, and of a row's title or second line: four lines hold less. */
export const NOTIFICATION_LIST_MAX_TEXT = 240
/** What is drawn of the value at the end of a row. */
export const NOTIFICATION_LIST_MAX_VALUE = 40

export const NotificationListToneSchema = z.enum(['success', 'warning', 'danger', 'info', 'muted'])
export type NotificationListTone = z.infer<typeof NotificationListToneSchema>

/** A text of a block, as it may be sent. */
export const NotificationWordsSchema = z
  .string()
  .max(NOTIFICATION_LIST_MAX_SENT_TEXT)
  .regex(/\S/, 'must hold a visible character')
const words = NotificationWordsSchema

export const NotificationListRowSchema = z.strictObject({
  title: words,
  /** A second line, under the title. */
  detail: words.optional(),
  /** At the end of the row: a time, a percentage, a state. */
  value: words.optional(),
  /**
   * The row in one line, said while the notification is closed in place of its title and value: for
   * a row those two alone would misstate ("Media not updated: disk full", not "Media 1.0 → 1.1").
   * It stands alone, so it also says what its section says when the reader needs that.
   */
  brief: words.optional(),
  /**
   * Not one of the things the list counts, but a word about them ("could not be read"). It is drawn
   * like any row, in no total.
   */
  remark: z.literal(true).optional(),
  /** The ink of `value`. Absent = quiet: the mark says it already. */
  valueTone: NotificationListToneSchema.optional(),
  /** The mark in front of the row. Neither `tone` nor `color` = no mark; `color` wins. */
  tone: NotificationListToneSchema.optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  /**
   * The device the row is about, when it is about one: what a reader offers per row (silence it,
   * take it out of the rule) is asked about this id. It travels as the `device` number of the
   * drawn item, which no node binds: a reader that does not know it draws the row as before.
   */
  deviceId: z.number().int().positive().optional(),
})
export type NotificationListRow = z.infer<typeof NotificationListRowSchema>

export const NotificationListSectionSchema = z.strictObject({
  title: words.optional(),
  /** Beside the title. A text only when a number is not the truth ("15+"). */
  count: z.union([z.number().int().nonnegative(), words.max(12)]).optional(),
  rows: z.array(NotificationListRowSchema).max(NOTIFICATION_LIST_MAX_ROWS),
})
export type NotificationListSection = z.infer<typeof NotificationListSectionSchema>

export const NotificationListBlockSchema = z
  .strictObject({
    kind: z.literal('list'),
    sections: z.array(NotificationListSectionSchema).min(1).max(NOTIFICATION_LIST_MAX_ROWS),
  })
  .refine((list) => rowsOf(list) > 0, {
    path: ['sections'],
    message: 'a list needs a row',
  })
  .refine((list) => rowsOf(list) <= NOTIFICATION_LIST_MAX_ROWS, {
    path: ['sections'],
    message: `a list is sent with at most ${NOTIFICATION_LIST_MAX_ROWS} rows`,
  })
export type NotificationListBlock = z.infer<typeof NotificationListBlockSchema>

function rowsOf(list: {
  readonly sections: readonly { readonly rows: readonly unknown[] }[]
}): number {
  return list.sections.reduce((sum, section) => sum + section.rows.length, 0)
}

/** A text that says something, or nothing. */
function said(text: string | undefined): string | undefined {
  const words = text?.trim() ?? ''
  return words === '' ? undefined : cutText(words, NOTIFICATION_LIST_MAX_SENT_TEXT)
}

/**
 * The same list as its schema takes it, for a hub producer whose words are not its own (an event
 * title, the name of a device): a row with no title, a blank text and an empty section go, a text
 * past the bound is cut. Every row stays, however many there are, and a `count` is left as given.
 * `undefined` when no row is left.
 */
export function fitNotificationList(
  list: NotificationListBlock,
): NotificationListBlock | undefined {
  const sections = list.sections.flatMap((section): NotificationListSection[] => {
    const rows = section.rows.flatMap((row): NotificationListRow[] => {
      const { title, detail, value, brief, ...marks } = row
      const name = said(title)
      if (name === undefined) return []
      const second = said(detail)
      const end = said(value)
      const line = said(brief)
      return [
        {
          ...marks,
          title: name,
          ...(second !== undefined ? { detail: second } : {}),
          ...(end !== undefined ? { value: end } : {}),
          ...(line !== undefined ? { brief: line } : {}),
        },
      ]
    })
    if (rows.length === 0) return []
    const title = said(section.title)
    const { title: _title, ...rest } = section
    return [{ ...rest, ...(title !== undefined ? { title } : {}), rows }]
  })
  return sections.length === 0 ? undefined : { ...list, sections }
}

/** What the parts of a row measure, as {@link PAGE_POINTS}; a text by its lines. */
const POINTS = { apart: 8, line: 1, title: 17, small: 15, between: 2 } as const
/** The mark in front of a row, and the gap between the parts of a row. */
const MARK_WIDTH = 8
const PART_GAP = 8
type Fields = Record<string, NotificationContentField>

const text = (v: string): NotificationContentField => ({ t: 'text', v })
const ink = (v: NotificationContentInk): NotificationContentField => ({
  t: 'ink',
  v,
})
const YES: NotificationContentField = { t: 'flag', v: true }

const countText = (section: NotificationListSection): string =>
  section.count === undefined ? '' : String(section.count)

const isMarked = (row: NotificationListRow): boolean =>
  row.color !== undefined || row.tone !== undefined

/** What the rows of one list use: the template draws no more than this. */
interface RowTraits {
  readonly marked: 'all' | 'some' | 'none'
  readonly detailed: 'all' | 'some' | 'none'
  readonly inked: boolean
  /** Which texts of some row do not fit one line. */
  readonly tall: Readonly<Record<'title' | 'detail' | 'value', boolean>>
}

/** How a row lies on the phone, at one width. */
interface RowLay {
  readonly title: number
  readonly detail: number
  readonly value: number
}

/** A row is laid out once, however many page sizes are tried with it. */
const LAID: Readonly<Record<DrawnWidth, WeakMap<NotificationListRow, RowLay>>> = {
  usual: new WeakMap(),
  large: new WeakMap(),
}

function layOf(row: NotificationListRow, width: DrawnWidth): RowLay {
  const laid = LAID[width].get(row) ?? layRow(row, width)
  LAID[width].set(row, laid)
  return laid
}

/** The value takes its own width, up to half of what the mark leaves; the title gets the rest. */
function layRow(row: NotificationListRow, width: DrawnWidth): RowLay {
  const line = DRAWN_WIDTH[width] - (isMarked(row) ? MARK_WIDTH + PART_GAP : 0) - PART_GAP
  const value = drawnTextWidth(row.value ?? '', 's')
  const beside = line - Math.min(value, line / 2)
  return {
    title: drawnTextLines(row.title, 'm', beside),
    detail: row.detail === undefined ? 0 : drawnTextLines(row.detail, 's', beside),
    value: drawnTextLines(row.value ?? '', 's', line / 2),
  }
}

const mostLines = (lines: number): number => Math.min(lines, NOTIFICATION_TEXT_LINES_MAX)

/** Whether the phone shows every word of a row, whatever text size its owner reads at. */
function isRowWhole(row: NotificationListRow): boolean {
  const { title, detail, value } = layOf(row, 'large')
  return (
    Math.max(title, detail, value) <= NOTIFICATION_TEXT_LINES_MAX &&
    Math.max(row.title.length, row.detail?.length ?? 0) <= NOTIFICATION_LIST_MAX_TEXT &&
    (row.value?.length ?? 0) <= NOTIFICATION_LIST_MAX_VALUE
  )
}

function headingLines(title: string, count: string, width: DrawnWidth): number {
  return drawnTextLines(title, 's', DRAWN_WIDTH[width] - PART_GAP - drawnTextWidth(count, 's'))
}

const isHeadingWhole = (title: string, count: string): boolean =>
  title.length <= NOTIFICATION_LIST_MAX_TEXT &&
  headingLines(title, count, 'large') <= NOTIFICATION_TEXT_LINES_MAX

/** The height of a row alone, in points at the default text size. */
function rowPoints(row: NotificationListRow): number {
  const { title, detail, value } = layOf(row, 'usual')
  const second = detail === 0 ? 0 : POINTS.between + mostLines(detail) * POINTS.small
  return Math.max(mostLines(title) * POINTS.title + second, mostLines(value) * POINTS.small)
}

function traitsOf(rows: readonly NotificationListRow[]): RowTraits {
  const share = (has: (row: NotificationListRow) => boolean): RowTraits['marked'] => {
    const held = rows.filter(has).length
    return held === 0 ? 'none' : held === rows.length ? 'all' : 'some'
  }
  return {
    marked: share(isMarked),
    detailed: share((row) => row.detail !== undefined),
    inked: rows.some((row) => row.valueTone !== undefined),
    tall: {
      title: rows.some((row) => layOf(row, 'large').title > 1),
      detail: rows.some((row) => layOf(row, 'large').detail > 1),
      value: rows.some((row) => layOf(row, 'large').value > 1),
    },
  }
}

/** The fields of one row, by the names {@link rowNode} binds. */
function rowFields(row: NotificationListRow, traits: RowTraits): Fields {
  return {
    name: text(cutText(row.title, NOTIFICATION_LIST_MAX_TEXT)),
    ...(row.color !== undefined
      ? { dot: { t: 'color', v: row.color } }
      : row.tone !== undefined
        ? { dot: ink(row.tone) }
        : {}),
    note: text(cutText(row.value ?? '', NOTIFICATION_LIST_MAX_VALUE)),
    ...(row.valueTone !== undefined ? { noteInk: ink(row.valueTone) } : {}),
    ...(row.detail !== undefined
      ? { detail: text(cutText(row.detail, NOTIFICATION_LIST_MAX_TEXT)) }
      : {}),
    ...(row.deviceId !== undefined ? { device: { t: 'number', v: row.deviceId } } : {}),
    ...(traits.marked === 'some' && isMarked(row) ? { marked: YES } : {}),
    ...(traits.detailed === 'some'
      ? { [row.detail === undefined ? 'single' : 'double']: YES }
      : {}),
  }
}

/** The lines a text may take; a text that needs one says nothing of it. */
const linesOf = (tall: boolean): { lines?: number } =>
  tall ? { lines: NOTIFICATION_TEXT_LINES_MAX } : {}

function headingNode(
  title: string,
  count: string,
  tall: boolean,
  showIf?: string,
): NotificationContentNode {
  return {
    kind: 'row',
    space: 'm',
    align: 'center',
    ...(showIf !== undefined ? { showIf } : {}),
    children: [
      {
        kind: 'text',
        bind: title,
        size: 's',
        ink: 'muted',
        grow: true,
        ...linesOf(tall),
      },
      { kind: 'text', bind: count, size: 's', ink: 'muted' },
    ],
  }
}

/** The mark, the title (with its second line when `detailed`) and the value of a row. */
function lineNode(
  traits: RowTraits,
  detailed: boolean | 'some',
  showIf?: string,
): NotificationContentNode {
  const detail: NotificationContentNode = {
    kind: 'text',
    bind: '$.detail',
    size: 's',
    ink: 'muted',
    ...linesOf(traits.tall.detail),
  }
  const mark: NotificationContentNode = {
    kind: 'column',
    fillBind: '$.dot',
    shape: 'circle',
    pad: 's',
    ...(traits.marked === 'some' ? { showIf: '$.marked' } : {}),
    children: [],
  }
  // One line: the title itself grows. The watch gives the value its whole width only then.
  const title: NotificationContentNode =
    detailed !== false
      ? {
          kind: 'column',
          space: 'xs',
          grow: true,
          children: [
            {
              kind: 'text',
              bind: '$.name',
              size: 'm',
              ...linesOf(traits.tall.title),
            },
            detailed === 'some'
              ? { kind: 'column', showIf: '$.double', children: [detail] }
              : detail,
          ],
        }
      : {
          kind: 'text',
          bind: '$.name',
          size: 'm',
          grow: true,
          ...linesOf(traits.tall.title),
        }
  return {
    kind: 'row',
    space: 'm',
    align: 'center',
    ...(showIf !== undefined ? { showIf } : {}),
    children: [
      ...(traits.marked === 'none' ? [] : [mark]),
      title,
      {
        kind: 'text',
        bind: '$.note',
        size: 's',
        ink: 'muted',
        ...(traits.inked ? { inkBind: '$.noteInk' } : {}),
        ...linesOf(traits.tall.value),
      },
    ],
  }
}

function rowNodes(traits: RowTraits, compact = false): NotificationContentNode[] {
  if (compact && traits.detailed === 'some') return [lineNode(traits, 'some')]
  if (traits.detailed !== 'some') return [lineNode(traits, traits.detailed === 'all')]
  return [lineNode(traits, false, '$.single'), lineNode(traits, true, '$.double')]
}

/** One row placed on its page, with what it draws above itself. */
interface PlacedRow {
  readonly row: NotificationListRow
  /** The section whose heading it draws. */
  readonly heads?: NotificationListSection
  readonly apart: boolean
  readonly lined: boolean
  /** The rows left out, on the last one drawn. */
  readonly left: number
}

function placed(
  list: NotificationListBlock,
  { perPage, keep, compact }: BlockPages,
): readonly PlacedRow[] {
  const total = rowsOf(list)
  const drawn = Math.min(total, keep)
  const rows: PlacedRow[] = []
  for (const section of list.sections) {
    for (const [at, row] of section.rows.entries()) {
      if (rows.length === drawn) return rows
      const opensPage = rows.length % perPage === 0
      const headed = section.title !== undefined && (at === 0 || opensPage)
      rows.push({
        row,
        ...(headed ? { heads: section } : {}),
        apart: headed && !opensPage && !compact,
        lined: (headed || !opensPage) && !compact,
        left: rows.length === drawn - 1 ? total - drawn : 0,
      })
    }
  }
  return rows
}

function pointsOf({ row, heads, apart, lined, left }: PlacedRow): number {
  const around = [
    ...(apart ? [POINTS.apart] : []),
    ...(heads !== undefined ? [headingPoints(heads.title ?? '', countText(heads))] : []),
    ...(lined ? [POINTS.line] : []),
    ...(left > 0 ? [PAGE_POINTS.closing] : []),
  ]
  return around.reduce<number>((sum, part) => sum + part + PAGE_POINTS.gap, rowPoints(row))
}
const headingPoints = (title: string, count: string): number =>
  mostLines(headingLines(title, count, 'usual')) * POINTS.small

/** Room above a section that does not open its page. */
const APART_NODE: NotificationContentNode = {
  kind: 'column',
  pad: 's',
  showIf: '$.apart',
  children: [],
}
/** Drawn by the row and not by `divided`, which would put it above a heading, never under it. */
const LINE_NODE: NotificationContentNode = {
  kind: 'column',
  showIf: '$.lined',
  children: [{ kind: 'divider' }],
}

/** Every section in one paged list. A section with no row draws nothing. */
function drawList(block: NotificationListBlock, head: string, pages: BlockPages): DrawnBlock {
  const rows = placed(block, pages)
  const traits = traitsOf(rows.map(({ row }) => row))
  const headings = rows.flatMap(({ heads }) => (heads === undefined ? [] : [heads]))
  const tallHeading = headings.some((s) => headingLines(s.title ?? '', countText(s), 'large') > 1)
  return {
    node: pagedNode({
      of: `${head}.items`,
      limit: pages.perPage,
      divided: false,
      item: [
        ...(rows.some(({ apart }) => apart) ? [APART_NODE] : []),
        ...(headings.length > 0
          ? [headingNode('$.title', '$.count', tallHeading, '$.headed')]
          : []),
        ...(rows.some(({ lined }) => lined) ? [LINE_NODE] : []),
        ...rowNodes(traits, pages.compact),
      ],
      closed: rowsOf(block) > rows.length,
    }),
    records: {},
    collections: {
      [`${head}.items`]: rows.map(({ row, heads, apart, lined, left }) => ({
        ...(heads !== undefined
          ? {
              headed: YES,
              title: headingText(heads.title ?? ''),
              count: text(countText(heads)),
            }
          : {}),
        ...(apart ? { apart: YES } : {}),
        ...(lined ? { lined: YES } : {}),
        ...rowFields(row, traits),
        ...closingFields(left, pages.more),
      })),
    },
    points: tallestPage(rows.map(pointsOf), pages.perPage),
    paged: rows.length > pages.perPage,
    whole:
      rows.length === rowsOf(block) &&
      rows.every(({ row }) => isRowWhole(row)) &&
      headings.every((section) => isHeadingWhole(section.title ?? '', countText(section))),
  }
}
const headingText = (title: string): NotificationContentField =>
  text(cutText(title, NOTIFICATION_LIST_MAX_TEXT))

/** One heading with a paged list of its own under it: a part of a drawing its author composes. */
export interface NotificationListPart {
  /** The head its data is bound under, its own in the drawing. */
  readonly head: string
  readonly title: string
  readonly count: string
  readonly rows: readonly NotificationListRow[]
}

/**
 * A part drawn (planning#1607), for a hub producer whose message is more than blocks: the heading
 * and the rows look as they do in a `list`. `limit` null = the heading and its count, no rows.
 */
export function drawListPart(
  { head, title, count, rows }: NotificationListPart,
  limit: number | null,
): DrawnBlock {
  const traits = traitsOf(rows)
  const heading = headingNode(
    `${head}.title`,
    `${head}.count`,
    headingLines(title, count, 'large') > 1,
  )
  const page = rows.map((row) => rowPoints(row) + POINTS.line + PAGE_POINTS.gap)
  const list = (perPage: number): NotificationContentNode =>
    pagedNode({
      of: `${head}.items`,
      limit: perPage,
      divided: true,
      item: rowNodes(traits),
      closed: false,
    })
  return {
    node: {
      kind: 'column',
      space: 'm',
      children: limit === null ? [heading] : [heading, list(limit)],
    },
    records: { [head]: { title: headingText(title), count: text(count) } },
    collections:
      limit === null ? {} : { [`${head}.items`]: rows.map((row) => rowFields(row, traits)) },
    points:
      headingPoints(title, count) +
      (limit === null ? 0 : PAGE_POINTS.gap + tallestPage(page, limit)),
    paged: limit !== null && rows.length > limit,
    whole: limit !== null && rows.every(isRowWhole) && isHeadingWhole(title, count),
  }
}

/** The dots of the tones where no theme is at hand (a mail): each reads on white and on black. */
const MARKS: Readonly<Record<NotificationListTone, string>> = {
  success: '#2E9E5B',
  warning: '#C77700',
  danger: '#E04B4B',
  info: '#3B82F6',
  muted: '#808080',
}

const urgencyField = ({ tone }: NotificationListRow): Pick<SaidRow, 'urgency'> =>
  tone === 'danger' || tone === 'warning' ? { urgency: tone } : {}

/** The dot of a row for a destination with no theme. */
export const markOf = ({
  tone,
  color,
}: Pick<NotificationListRow, 'tone' | 'color'>): string | undefined =>
  color ?? (tone === undefined ? undefined : MARKS[tone])

function sayRow(row: NotificationListRow): SaidRow {
  const mark = markOf(row)
  return {
    title: row.title,
    ...(row.detail !== undefined ? { detail: row.detail } : {}),
    ...(row.value !== undefined ? { value: row.value } : {}),
    ...(mark !== undefined ? { mark } : {}),
    ...urgencyField(row),
    ...(row.remark === true ? { remark: true } : {}),
  }
}

/** A section with no row is said by nobody, as it is drawn by nobody. */
function sayList(block: NotificationListBlock): readonly SaidSection[] {
  return block.sections
    .filter(({ rows }) => rows.length > 0)
    .map(({ title, count, rows }) => ({
      ...(title === undefined
        ? {}
        : { heading: count === undefined ? title : `${title} (${count})` }),
      rows: rows.map(sayRow),
    }))
}

/** Rows go from the end, those of danger and warning last; a section weighs with its first row. */
function listWithin(block: NotificationListBlock, max: number): BlockWithin<NotificationListBlock> {
  const placed = block.sections.flatMap((section) => {
    const head = storedBytes({ ...section, rows: [] })
    return section.rows.map((row) => ({
      row,
      section,
      head,
      bytes: storedBytes(row),
      urgency: urgencyField(row).urgency,
    }))
  })
  const whole = storedBytes(block)
  const { kept, used, urgent } = keepUrgentRows(placed, max)
  if (whole <= max) return { block, left: 0, used: whole, urgent }

  const sections = block.sections
    .map((section) => ({
      ...section,
      rows: section.rows.filter((row) => kept.has(row)),
    }))
    .filter((section) => section.rows.length > 0)
  return {
    ...(sections.length > 0 ? { block: { ...block, sections } } : {}),
    left: rowsLeftOut(placed.flatMap(({ row }) => (kept.has(row) ? [] : [row]))),
    used,
    urgent,
  }
}

/** A value that is an hour, or a span of hours, of which the closed line says where it begins. */
const HOUR = /^[\u2013-]?\d{1,2}:\d{2}(?:\s?[ap]\.?m\b\.?)?/i

/** "Tomorrow" of a heading "Tomorrow — Fri 25 Dec". */
const headOf = (title: string): string => title.split(' \u2014 ')[0] ?? title

function closedRow(row: NotificationListRow, section: string | undefined): ClosedRow {
  const value = row.brief === undefined ? row.value : undefined
  const hour = value === undefined ? undefined : HOUR.exec(value)?.[0]
  return {
    title: row.brief ?? row.title,
    ...(row.brief === undefined ? {} : { sentence: true }),
    ...(hour !== undefined ? { before: hour } : value !== undefined ? { after: value } : {}),
    // A line its sender wrote stands alone: nothing is put before it or after it.
    ...(section === undefined || row.brief !== undefined ? {} : { section: headOf(section) }),
    ...urgencyField(row),
    ...(row.remark === true ? { remark: true } : {}),
  }
}

/** How many things a section is about: what its sender says, never fewer than it sent. */
function countOf({ count, rows }: NotificationListSection): number | null {
  const sent = rows.filter((row) => row.remark !== true).length
  if (count === undefined) return sent
  return typeof count === 'number' ? Math.max(count, sent) : null
}

function closeList(block: NotificationListBlock, leads: boolean): ClosedBlock {
  const sections = block.sections.filter(({ rows }) => rows.length > 0)
  return {
    total: sections.map(countOf).reduce(addKnown, 0),
    rows: sections.flatMap(({ title, rows }, at) =>
      rows.map((row) => closedRow(row, leads && at === 0 ? undefined : title)),
    ),
  }
}

export const notificationListBlockKind: NotificationBlockKind<NotificationListBlock> = {
  rows: rowsOf,
  draw: drawList,
  say: sayList,
  within: listWithin,
  close: closeList,
}
