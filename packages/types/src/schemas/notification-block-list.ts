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
import type { DrawnBlock, NotificationBlockKind, SpokenLine } from './notification-block.js'
import type {
  NotificationContentField,
  NotificationContentInk,
  NotificationContentNode,
} from './notification-content.js'

/** The most rows one list holds, over all its sections. */
export const NOTIFICATION_LIST_MAX_ROWS = 100
export const NOTIFICATION_LIST_MAX_SECTIONS = 40
/** The longest title of a section, and title or second line of a row. */
export const NOTIFICATION_LIST_MAX_TEXT = 120
/** The longest value at the end of a row. */
export const NOTIFICATION_LIST_MAX_VALUE = 40

export const NotificationListToneSchema = z.enum(['success', 'warning', 'danger', 'info', 'muted'])
export type NotificationListTone = z.infer<typeof NotificationListToneSchema>

const words = (max: number): z.ZodString =>
  z.string().max(max).regex(/\S/, 'must hold a visible character')

export const NotificationListRowSchema = z.strictObject({
  title: words(NOTIFICATION_LIST_MAX_TEXT),
  /** A second line, under the title. */
  detail: words(NOTIFICATION_LIST_MAX_TEXT).optional(),
  /** At the end of the row: a time, a percentage, a state. */
  value: words(NOTIFICATION_LIST_MAX_VALUE).optional(),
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
  title: words(NOTIFICATION_LIST_MAX_TEXT).optional(),
  /** Beside the title. A text only when a number is not the truth ("15+"). */
  count: z.union([z.number().int().nonnegative(), words(12)]).optional(),
  rows: z.array(NotificationListRowSchema).max(NOTIFICATION_LIST_MAX_ROWS),
})
export type NotificationListSection = z.infer<typeof NotificationListSectionSchema>

export const NotificationListBlockSchema = z
  .strictObject({
    kind: z.literal('list'),
    sections: z.array(NotificationListSectionSchema).min(1).max(NOTIFICATION_LIST_MAX_SECTIONS),
  })
  .refine((list) => rowsOf(list) > 0, { path: ['sections'], message: 'a list needs a row' })
  .refine((list) => rowsOf(list) <= NOTIFICATION_LIST_MAX_ROWS, {
    path: ['sections'],
    message: `a list holds at most ${NOTIFICATION_LIST_MAX_ROWS} rows`,
  })
export type NotificationListBlock = z.infer<typeof NotificationListBlockSchema>

function rowsOf(list: {
  readonly sections: readonly { readonly rows: readonly unknown[] }[]
}): number {
  return list.sections.reduce((sum, section) => sum + section.rows.length, 0)
}

function cut(text: string, max: number): string {
  if (text.length <= max) return text
  // By code point, so a cut never leaves half of a surrogate pair.
  let kept = ''
  for (const letter of text) {
    if (kept.length + letter.length > max - 1) break
    kept += letter
  }
  return `${kept.trimEnd()}…`
}

/** The text of a field within its bound, absent when it says nothing. */
function fitted(text: string | undefined, max: number): string | undefined {
  const trimmed = text?.trim() ?? ''
  return trimmed === '' ? undefined : cut(trimmed, max)
}

/**
 * The same list within the bounds, for a hub producer whose words and numbers are not its own (an
 * event title, every device of a house): long texts end in "…", a row with no title and an empty
 * section go, rows past the bound go. A section's `count` is left as given, so it still says how
 * many there are. `undefined` when no row is left.
 */
export function fitNotificationList(
  list: NotificationListBlock,
): NotificationListBlock | undefined {
  const sections: NotificationListSection[] = []
  let room = NOTIFICATION_LIST_MAX_ROWS
  for (const section of list.sections) {
    const rows = section.rows
      .flatMap((row): NotificationListRow[] => {
        const title = fitted(row.title, NOTIFICATION_LIST_MAX_TEXT)
        if (title === undefined) return []
        const detail = fitted(row.detail, NOTIFICATION_LIST_MAX_TEXT)
        const value = fitted(row.value, NOTIFICATION_LIST_MAX_VALUE)
        const { detail: _detail, value: _value, ...rest } = row
        return [
          {
            ...rest,
            title,
            ...(detail !== undefined ? { detail } : {}),
            ...(value !== undefined ? { value } : {}),
          },
        ]
      })
      .slice(0, room)
    if (rows.length === 0) continue
    room -= rows.length
    const title = fitted(section.title, NOTIFICATION_LIST_MAX_TEXT)
    sections.push({
      ...(title !== undefined ? { title } : {}),
      ...(section.count !== undefined ? { count: section.count } : {}),
      rows,
    })
    if (room === 0 || sections.length === NOTIFICATION_LIST_MAX_SECTIONS) break
  }
  return sections.length === 0 ? undefined : { kind: 'list', sections }
}

/**
 * What the parts of a page measure on the phone, in points at its default text size (every text of
 * the template is one line). Measured on the renderer that shipped the pager.
 */
const POINTS = {
  gap: 8,
  apart: 8,
  heading: 15,
  line: 1,
  single: 17,
  double: 34,
  pager: 44,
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

function pagedNode(
  of: string,
  limit: number,
  item: NotificationContentNode,
  divided: boolean,
): NotificationContentNode {
  return {
    kind: 'list',
    of,
    axis: 'column',
    space: 'm',
    limit,
    ...(divided ? { divided: true } : {}),
    paged: true,
    item,
    // What a renderer without the pager draws in the last slot of the first page.
    overflow: { kind: 'text', bind: '$.moreText', size: 's', ink: 'muted' },
  }
}

/** One row placed on its page, with what it draws above itself. */
interface PlacedRow {
  readonly row: NotificationListRow
  /** The section whose heading it draws. */
  readonly heads?: NotificationListSection
  readonly apart: boolean
  readonly lined: boolean
}

function placed(list: NotificationListBlock, limit: number): readonly PlacedRow[] {
  const rows: PlacedRow[] = []
  for (const section of list.sections) {
    for (const [at, row] of section.rows.entries()) {
      const opensPage = rows.length % limit === 0
      const headed = section.title !== undefined && (at === 0 || opensPage)
      rows.push({
        row,
        ...(headed ? { heads: section } : {}),
        apart: headed && !opensPage,
        lined: headed || !opensPage,
      })
    }
  }
  return rows
}

function pointsOf({ row, heads, apart, lined }: PlacedRow): number {
  const above = [
    ...(apart ? [POINTS.apart] : []),
    ...(heads !== undefined ? [POINTS.heading] : []),
    ...(lined ? [POINTS.line] : []),
  ]
  const own: number = row.detail === undefined ? POINTS.single : POINTS.double
  return above.reduce<number>((sum, part) => sum + part + POINTS.gap, own)
}

/** The tallest page of a list in points, its pager included when it turns pages. */
function tallestPage(rows: readonly PlacedRow[], limit: number): number {
  let tallest = 0
  for (let first = 0; first < rows.length; first += limit) {
    const page = rows.slice(first, first + limit)
    const points = page.reduce((sum, row) => sum + pointsOf(row), POINTS.gap * (page.length - 1))
    tallest = Math.max(tallest, points)
  }
  return rows.length > limit ? tallest + POINTS.gap + POINTS.pager : tallest
}

/** Every section in one paged list. A section with no row draws nothing. */
function drawList(block: NotificationListBlock, head: string, limit: number): DrawnBlock {
  const traits = traitsOf(block.sections.flatMap((section) => section.rows))
  const rows = placed(block, limit)
  const item: NotificationContentNode = {
    kind: 'column',
    space: 'm',
    children: [
      // Room above a section that does not open its page.
      { kind: 'column', pad: 's', showIf: '$.apart', children: [] },
      { kind: 'column', showIf: '$.headed', children: [headingNode('$.title', '$.count')] },
      // Drawn by the row and not by `divided`, which would put it above a heading, never under it.
      { kind: 'column', showIf: '$.lined', children: [{ kind: 'divider' }] },
      ...rowNodes(traits),
    ],
  }
  return {
    node: pagedNode(`${head}.items`, limit, item, false),
    records: {},
    collections: {
      [`${head}.items`]: rows.map(({ row, heads, apart, lined }) => ({
        ...(heads !== undefined
          ? { headed: YES, title: text(heads.title ?? ''), count: text(countText(heads)) }
          : {}),
        ...(apart ? { apart: YES } : {}),
        ...(lined ? { lined: YES } : {}),
        ...rowFields(row, traits),
      })),
    },
    points: tallestPage(rows, limit),
    paged: rows.length > limit,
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

export const notificationListBlockKind: NotificationBlockKind<NotificationListBlock> = {
  draw: drawList,
  say: sayList,
}
