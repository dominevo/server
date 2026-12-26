/**
 * How a block of rows turns pages (planning#1607), for every kind that has rows. One page when they
 * all fit, pages otherwise. Rows past what one content carries are left out from the end, never
 * silently: the last page closes with how many ("and 37 more").
 *
 * The closing line belongs to the last ROW, not to an item of its own: the pager counts items.
 */
import type { NotificationContentField, NotificationContentNode } from './notification-content.js'

/** How much of a block one drawing holds. */
export interface BlockPages {
  /** The most rows on one page. */
  readonly perPage: number
  /** The most rows drawn, over all the pages. */
  readonly keep: number
  /**
   * Leave out what only makes the rows easier on the eye (lines, room above a heading): the message
   * has more blocks than a tree holds with it.
   */
  readonly compact: boolean
  /** The closing line, for the number of rows left out. */
  readonly more: BlockMoreWords
}
export type BlockMoreWords = (left: number) => string

/** The same for a closed notification, which may not know how many are left: null. */
export type ClosedMoreWords = (left: number | null) => string

/** The closing line when the caller has no language to say it in. */
export const plainMore: ClosedMoreWords = (left) => (left === null ? '…' : `+${left}`)

/**
 * What the shared parts of a page measure on the phone, in points at its default text size. Measured
 * on the renderer that shipped the pager.
 */
export const PAGE_POINTS = { gap: 8, pager: 44, closing: 15 } as const

/** The fields the closing line adds to the last row drawn. */
export function closingFields(left: number, more: BlockMoreWords): ItemFields {
  return left === 0 ? {} : { closing: { t: 'flag', v: true }, rest: { t: 'text', v: more(left) } }
}
type ItemFields = Record<string, NotificationContentField>

/**
 * A list that turns pages when it has more items than `limit`. `closed` = its last item says how
 * many rows were left out.
 */
export function pagedNode(options: {
  readonly of: string
  readonly limit: number
  readonly divided: boolean
  /** The parts of one item, from the top. */
  readonly item: readonly NotificationContentNode[]
  readonly closed: boolean
}): NotificationContentNode {
  const { of, limit, divided, item, closed } = options
  const [only, ...others] = item
  const closing: NotificationContentNode = {
    kind: 'column',
    showIf: '$.closing',
    children: [{ kind: 'text', bind: '$.rest', size: 's', ink: 'muted' }],
  }
  return {
    kind: 'list',
    of,
    axis: 'column',
    space: 'm',
    limit,
    ...(divided ? { divided: true } : {}),
    paged: true,
    item:
      only !== undefined && others.length === 0 && !closed
        ? only
        : {
            kind: 'column',
            space: 'm',
            children: closed ? [...item, closing] : [...item],
          },
    // What a renderer without the pager draws in the last slot of the first page.
    overflow: { kind: 'text', bind: '$.moreText', size: 's', ink: 'muted' },
  }
}

/** The tallest page of these items in points, with the pager when they turn pages. */
export function tallestPage(points: readonly number[], limit: number): number {
  let tallest = 0
  for (let first = 0; first < points.length; first += limit) {
    const page = points.slice(first, first + limit)
    const height = page.reduce((sum, own) => sum + own, PAGE_POINTS.gap * (page.length - 1))
    tallest = Math.max(tallest, height)
  }
  return points.length > limit ? tallest + PAGE_POINTS.gap + PAGE_POINTS.pager : tallest
}

/** `text` within `max` characters, ending in "…" after a whole word (a lone long one is broken). */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text
  // By code point, so a cut never leaves half of a surrogate pair.
  let kept = ''
  for (const letter of text) {
    if (kept.length + letter.length > max - 1) break
    kept += letter
  }
  const word = /\s/.test(text.charAt(kept.length)) ? kept.length : kept.lastIndexOf(' ')
  return `${(word > max / 2 ? kept.slice(0, word) : kept).trimEnd()}…`
}

/** Two numbers of things together: not known when one of them is not. */
export const addKnown = (sum: number | null, more: number | null): number | null =>
  sum === null || more === null ? null : sum + more

const URGENCY = { danger: 0, warning: 1 } as const

/** Where a row stands when the urgent ones come first; `toSorted` keeps the order of equals. */
export const urgencyRankOf = (urgency: 'danger' | 'warning' | undefined): number =>
  urgency === undefined ? 2 : URGENCY[urgency]

/** How many rows a cut left out: the remarks are counted only when nothing else is missing. */
export function rowsLeftOut(rows: readonly { readonly remark?: true }[]): number {
  const things = rows.filter((row) => row.remark !== true).length
  return things === 0 ? rows.length : things
}

const encoder = new TextEncoder()
/** The bytes a part adds to the JSON of its block, with the comma after it. */
export const storedBytes = (part: unknown): number =>
  encoder.encode(JSON.stringify(part)).length + 1

/** A row to be kept or left out, with what it weighs and what its section adds before its first row. */
export interface WeighedRow<Row, Section> {
  readonly row: Row
  readonly section: Section
  readonly head: number
  readonly bytes: number
  readonly urgency: 'danger' | 'warning' | undefined
}
export interface KeptRows<Row> {
  readonly kept: ReadonlySet<Row>
  readonly used: number
  /** The bytes of every urgent row, and of their sections. */
  readonly urgent: number
}

/** The rows that fit `max` bytes: they go from the end, those of danger and warning last. */
export function keepUrgentRows<Row, Section>(
  rows: readonly WeighedRow<Row, Section>[],
  max: number,
): KeptRows<Row> {
  const urgentRows = rows.filter(({ urgency }) => urgency !== undefined)
  const heads = new Map(urgentRows.map(({ section, head }) => [section, head]))
  const urgent =
    urgentRows.reduce((sum, { bytes }) => sum + bytes, 0) +
    [...heads.values()].reduce((sum, head) => sum + head, 0)
  const kept = new Set<Row>()
  const opened = new Set<Section>()
  let used = 0
  for (const { row, section, head, bytes } of rows.toSorted(
    (a, b) => urgencyRankOf(a.urgency) - urgencyRankOf(b.urgency),
  )) {
    const cost = bytes + (opened.has(section) ? 0 : head)
    if (used + cost > max) break
    kept.add(row)
    opened.add(section)
    used += cost
  }
  return { kept, used, urgent }
}
