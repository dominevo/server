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
  ClosedBlock,
  ClosedRow,
  DrawnBlock,
  NotificationBlockKind,
  SpokenLine,
} from './notification-block.js'
import {
  type BlockPages,
  closingFields,
  cutText,
  PAGE_POINTS,
  pagedNode,
  tallestPage,
} from './notification-block-pages.js'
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
/** The longest text a list may be sent with; a line shows the lengths below. */
export const NOTIFICATION_LIST_MAX_SENT_TEXT = 2000
/** What is shown of a section's title, and of a row's title or second line. */
export const NOTIFICATION_LIST_MAX_TEXT = 120
/** What is shown of the value at the end of a row. */
export const NOTIFICATION_LIST_MAX_VALUE = 40

export const NotificationListToneSchema = z.enum(['success', 'warning', 'danger', 'info', 'muted'])
export type NotificationListTone = z.infer<typeof NotificationListToneSchema>

const words = z
  .string()
  .max(NOTIFICATION_LIST_MAX_SENT_TEXT)
  .regex(/\S/, 'must hold a visible character')

export const NotificationListRowSchema = z.strictObject({
  title: words,
  /** A second line, under the title. */
  detail: words.optional(),
  /** At the end of the row: a time, a percentage, a state. */
  value: words.optional(),
  /**
   * What a closed notification says of the row, in place of its title and value: for a row those two
   * alone would misstate ("Failed: Media", not "Media 1.0 → 1.1").
   */
  closed: words.optional(),
  /** The ink of `value`. Absent = quiet: the mark says it already. */
  valueTone: NotificationListToneSchema.optional(),
  /** The mark in front of the row. Neither `tone` nor `color` = no mark; `color` wins. */
  tone: NotificationListToneSchema.optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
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
    /**
     * What the rows are, in the plural ("events"): the closed notification counts with it. Absent =
     * the number alone.
     */
    noun: words.max(NOTIFICATION_LIST_MAX_VALUE).optional(),
    sections: z.array(NotificationListSectionSchema).min(1).max(NOTIFICATION_LIST_MAX_ROWS),
  })
  .refine((list) => rowsOf(list) > 0, { path: ['sections'], message: 'a list needs a row' })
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
  return (text?.trim() ?? '') === '' ? undefined : text?.trim()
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
      const { title, detail, value, ...marks } = row
      const name = said(title)
      if (name === undefined) return []
      const second = said(detail)
      const end = said(value)
      return [
        {
          ...marks,
          title: name,
          ...(second !== undefined ? { detail: second } : {}),
          ...(end !== undefined ? { value: end } : {}),
        },
      ]
    })
    if (rows.length === 0) return []
    const title = said(section.title)
    const { title: _title, ...rest } = section
    return [{ ...rest, ...(title !== undefined ? { title } : {}), rows }]
  })
  return sections.length === 0 ? undefined : trimList({ ...list, sections })
}

/** The list with its texts cut to what is shown of them. */
function trimList(list: NotificationListBlock): NotificationListBlock {
  return {
    ...list,
    sections: list.sections.map((section) => ({
      ...section,
      ...(section.title !== undefined
        ? { title: cutText(section.title, NOTIFICATION_LIST_MAX_TEXT) }
        : {}),
      rows: section.rows.map((row) => ({
        ...row,
        title: cutText(row.title, NOTIFICATION_LIST_MAX_TEXT),
        ...(row.detail !== undefined
          ? { detail: cutText(row.detail, NOTIFICATION_LIST_MAX_TEXT) }
          : {}),
        ...(row.value !== undefined
          ? { value: cutText(row.value, NOTIFICATION_LIST_MAX_VALUE) }
          : {}),
        ...(row.closed !== undefined
          ? { closed: cutText(row.closed, NOTIFICATION_LIST_MAX_TEXT) }
          : {}),
      })),
    })),
  }
}

/** What the parts of a row measure, as {@link PAGE_POINTS}; every text of the template is one line. */
const POINTS = {
  apart: 8,
  heading: 15,
  line: 1,
  single: 17,
  double: 34,
} as const
type Fields = Record<string, NotificationContentField>

const text = (v: string): NotificationContentField => ({ t: 'text', v })
const ink = (v: NotificationContentInk): NotificationContentField => ({ t: 'ink', v })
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
  }
}

/** The fields of one row, by the names {@link rowNode} binds. */
function rowFields(row: NotificationListRow, traits: RowTraits): Fields {
  return {
    name: text(row.title),
    ...(row.color !== undefined
      ? { dot: { t: 'color', v: row.color } }
      : row.tone !== undefined
        ? { dot: ink(row.tone) }
        : {}),
    note: text(row.value ?? ''),
    ...(row.valueTone !== undefined ? { noteInk: ink(row.valueTone) } : {}),
    ...(row.detail !== undefined ? { detail: text(row.detail) } : {}),
    ...(traits.marked === 'some' && isMarked(row) ? { marked: YES } : {}),
    ...(traits.detailed === 'some'
      ? { [row.detail === undefined ? 'single' : 'double']: YES }
      : {}),
  }
}

function headingNode(title: string, count: string): NotificationContentNode {
  return {
    kind: 'row',
    space: 'm',
    align: 'center',
    children: [
      { kind: 'text', bind: title, size: 's', ink: 'muted', grow: true },
      { kind: 'text', bind: count, size: 's', ink: 'muted' },
    ],
  }
}

/** The mark, the title (with its second line when `detailed`) and the value of a row. */
function lineNode(traits: RowTraits, detailed: boolean, showIf?: string): NotificationContentNode {
  const mark: NotificationContentNode = {
    kind: 'column',
    fillBind: '$.dot',
    shape: 'circle',
    pad: 's',
    ...(traits.marked === 'some' ? { showIf: '$.marked' } : {}),
    children: [],
  }
  // One line: the title itself grows. The watch gives the value its whole width only then.
  const title: NotificationContentNode = detailed
    ? {
        kind: 'column',
        space: 'xs',
        grow: true,
        children: [
          { kind: 'text', bind: '$.name', size: 'm' },
          { kind: 'text', bind: '$.detail', size: 's', ink: 'muted' },
        ],
      }
    : { kind: 'text', bind: '$.name', size: 'm', grow: true }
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
      },
    ],
  }
}

function rowNodes(traits: RowTraits): NotificationContentNode[] {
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

function placed(list: NotificationListBlock, { perPage, keep }: BlockPages): readonly PlacedRow[] {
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
        apart: headed && !opensPage,
        lined: headed || !opensPage,
        left: rows.length === drawn - 1 ? total - drawn : 0,
      })
    }
  }
  return rows
}

function pointsOf({ row, heads, apart, lined, left }: PlacedRow): number {
  const around = [
    ...(apart ? [POINTS.apart] : []),
    ...(heads !== undefined ? [POINTS.heading] : []),
    ...(lined ? [POINTS.line] : []),
    ...(left > 0 ? [PAGE_POINTS.closing] : []),
  ]
  const own: number = row.detail === undefined ? POINTS.single : POINTS.double
  return around.reduce<number>((sum, part) => sum + part + PAGE_POINTS.gap, own)
}

/** Every section in one paged list. A section with no row draws nothing. */
function drawList(block: NotificationListBlock, head: string, pages: BlockPages): DrawnBlock {
  const rows = placed(block, pages)
  const traits = traitsOf(rows.map(({ row }) => row))
  return {
    node: pagedNode({
      of: `${head}.items`,
      limit: pages.perPage,
      divided: false,
      item: [
        // Room above a section that does not open its page.
        { kind: 'column', pad: 's', showIf: '$.apart', children: [] },
        { kind: 'column', showIf: '$.headed', children: [headingNode('$.title', '$.count')] },
        // Drawn by the row and not by `divided`, which would put it above a heading, never under it.
        { kind: 'column', showIf: '$.lined', children: [{ kind: 'divider' }] },
        ...rowNodes(traits),
      ],
      closed: rowsOf(block) > rows.length,
    }),
    records: {},
    collections: {
      [`${head}.items`]: rows.map(({ row, heads, apart, lined, left }) => ({
        ...(heads !== undefined
          ? { headed: YES, title: text(heads.title ?? ''), count: text(countText(heads)) }
          : {}),
        ...(apart ? { apart: YES } : {}),
        ...(lined ? { lined: YES } : {}),
        ...rowFields(row, traits),
        ...closingFields(left, pages.more),
      })),
    },
    points: tallestPage(rows.map(pointsOf), pages.perPage),
    paged: rows.length > pages.perPage,
  }
}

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
): Pick<DrawnBlock, 'node' | 'records' | 'collections'> {
  const traits = traitsOf(rows)
  const heading = headingNode(`${head}.title`, `${head}.count`)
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
    records: { [head]: { title: text(title), count: text(count) } },
    collections:
      limit === null ? {} : { [`${head}.items`]: rows.map((row) => rowFields(row, traits)) },
  }
}

function sayList(block: NotificationListBlock): readonly SpokenLine[] {
  return block.sections.flatMap((section, at) => {
    const count = section.count === undefined ? '' : ` (${section.count})`
    const heading: readonly SpokenLine[] =
      section.title === undefined ? [] : [{ text: `${section.title}${count}`, apart: at > 0 }]
    return [
      ...heading,
      ...section.rows.map((row) => ({
        text: `• ${[row.title, row.detail, row.value].filter((part) => part !== undefined).join(' · ')}`,
        row: true,
      })),
    ]
  })
}

/** A value that is an hour, or a span of hours, of which the closed line says where it begins. */
const HOUR = /^[\u2013-]?\d{1,2}:\d{2}(?:\s?[ap]\.?m\b\.?)?/i

/** "Tomorrow" of a heading "Tomorrow — Fri 25 Dec". */
const headOf = (title: string): string => title.split(' \u2014 ')[0] ?? title

function closedRow(row: NotificationListRow, section: string | undefined): ClosedRow {
  const value = row.closed === undefined ? row.value : undefined
  const hour = value === undefined ? undefined : HOUR.exec(value)?.[0]
  return {
    title: row.closed ?? row.title,
    ...(hour !== undefined ? { before: hour } : value !== undefined ? { after: value } : {}),
    ...(section === undefined ? {} : { section: headOf(section) }),
    ...(row.tone === 'danger' || row.tone === 'warning' ? { urgency: row.tone } : {}),
  }
}

function closeList(block: NotificationListBlock, leads: boolean): ClosedBlock {
  const sections = block.sections.filter(({ rows }) => rows.length > 0)
  return {
    // A sender that left rows out may say so in a section's count.
    total: sections.reduce(
      (sum, { count, rows }) =>
        sum + (typeof count === 'number' ? Math.max(count, rows.length) : rows.length),
      0,
    ),
    ...(block.noun === undefined ? {} : { noun: block.noun }),
    rows: sections.flatMap(({ title, rows }, at) =>
      rows.map((row) => closedRow(row, leads && at === 0 ? undefined : title)),
    ),
  }
}

export const notificationListBlockKind: NotificationBlockKind<NotificationListBlock> = {
  trim: trimList,
  rows: rowsOf,
  draw: drawList,
  say: sayList,
  close: closeList,
}
