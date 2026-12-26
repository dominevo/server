/**
 * The blocks of a notification as text (planning#1614), for every destination that draws nothing:
 * one rule for all, in the style and within the limit a destination declares. Row texts come from
 * outside, so each style escapes them, and the limit is measured on what is sent.
 */
import type { TargetKindCaps } from '../capabilities/notification-output.cap.js'
import type { SaidRow, SaidSection } from './notification-block.js'
import { type BlockMoreWords, cutText } from './notification-block-pages.js'
import { type NotificationBlock, saidSections } from './notification-blocks.js'

/** The text of the blocks where no destination has a limit of its own: the history and the app. */
export const NOTIFICATION_BLOCKS_TEXT_MAX = 2000

const COUNT = '{{count}}'
/** The closing line when the caller has no language to say it in. */
export const PLAIN_MORE = `+${COUNT}`
/** The closing line for a number, from its words with `{{count}}` in them. */
export const moreWordsOf =
  (words: string): BlockMoreWords =>
  (left) =>
    words.replaceAll(COUNT, String(left))

/** `text` is no markup; the others are what `TargetKindCaps.listStyle` names. */
export type BlocksTextStyle = 'text' | NonNullable<TargetKindCaps['listStyle']>

export interface BlocksTextLimit {
  readonly max: number
  /**
   * What `max` counts. Absent = characters as sent; `shown` = characters of html as it reads, without
   * tags and with an entity as one; `json-bytes` = bytes of the text inside a JSON document.
   */
  readonly unit?: 'bytes' | 'json-bytes' | 'shown'
}

export interface BlocksTextOptions extends BlocksTextLimit {
  readonly style?: BlocksTextStyle
  /** The closing line, `{{count}}` for the number of rows left out. */
  readonly more?: string
  /** Rows the blocks had and no longer hold. */
  readonly left?: number
}

export interface BlocksText {
  readonly text: string
  /** The rows left out, as the closing line says. */
  readonly left: number
  /** Something is missing: rows, or the end of the only one said. */
  readonly cut: boolean
}

/** How one style writes the parts. Every part closes what it opens: a cut falls between two. */
interface StyleWriter {
  readonly open: string
  readonly close: string
  /** `apart`: something stands before it. */
  readonly heading: (text: string, apart: boolean) => string
  /** `first`: nothing stands before it. */
  readonly row: (
    row: SaidRow,
    place: { readonly first: boolean; readonly apart: boolean },
  ) => string
  readonly closing: (text: string) => string
}

const HTML: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}
const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (sign) => HTML[sign] ?? sign)
const escapeMarkdown = (text: string): string => text.replace(/[\\*_~`|<>[\]]/g, '\\$&')

/**
 * WhatsApp has no escape: a sign that formats is written as the letter that looks like it, the only
 * way that surely leaves the words as they were sent.
 */
const LOOKALIKES: Readonly<Record<string, string>> = {
  '*': '\u2217',
  _: '\u02CD',
  '~': '\u223C',
  '`': '\u02CB',
}
const escapeWhatsapp = (text: string): string =>
  text.replace(/[*_~`]/g, (sign) => LOOKALIKES[sign] ?? sign)

/** Section by section, one row a line. */
function lines(escape: (text: string) => string, bold: (text: string) => string): StyleWriter {
  return {
    open: '',
    close: '',
    heading: (text, apart) => `${apart ? '\n\n' : ''}${bold(escape(text))}`,
    row: ({ title, detail, value, measured }, { first, apart }) => {
      const parts = (
        measured === true && value !== undefined
          ? [`${title}: ${value}`, detail]
          : [title, detail, value]
      ).filter((part) => part !== undefined)
      return `${first ? '' : apart ? '\n\n' : '\n'}\u2022 ${parts.map(escape).join(' \u00B7 ')}`
    },
    closing: (text) => `\n${escape(text)}`,
  }
}

const CELL = 'padding:6px 0;border-bottom:1px solid #999999;vertical-align:top'

/**
 * A table for a mail. It names no ink and no ground, so it reads on a light and on a dark page, and
 * without its styles it is still a table with a heading over every section.
 */
const TABLE: StyleWriter = {
  open: '<table style="width:100%;max-width:640px;border-collapse:collapse">',
  close: '</table>',
  heading: (text) =>
    `<tr><th colspan="2" align="left" style="padding:16px 0 4px;text-align:left">${escapeHtml(text)}</th></tr>`,
  row: ({ title, detail, value, mark }, { apart }) => {
    const gap = apart ? '<tr><td colspan="2" style="padding:8px 0"></td></tr>' : ''
    const dot = mark === undefined ? '' : `<span style="color:${escapeHtml(mark)}">&#9679;</span> `
    const second = detail === undefined ? '' : `<br><small>${escapeHtml(detail)}</small>`
    return (
      `${gap}<tr><td style="${CELL}">${dot}${escapeHtml(title)}${second}</td>` +
      `<td align="right" style="${CELL};padding-left:16px;text-align:right">${escapeHtml(value ?? '')}</td></tr>`
    )
  },
  closing: (text) => `<tr><td colspan="2" style="padding:8px 0">${escapeHtml(text)}</td></tr>`,
}

const WRITERS: Readonly<Record<BlocksTextStyle, StyleWriter>> = {
  text: lines(
    (text) => text,
    (text) => text,
  ),
  'html-table': TABLE,
  html: lines(escapeHtml, (text) => `<b>${text}</b>`),
  markdown: lines(escapeMarkdown, (text) => `**${text}**`),
  whatsapp: lines(escapeWhatsapp, (text) => `*${text}*`),
}

/** The style a destination gets: the one it declares, when it also takes the format it is written in. */
export function blocksTextStyle({
  listStyle,
  format,
}: Pick<TargetKindCaps, 'listStyle' | 'format'>): BlocksTextStyle {
  if (listStyle === undefined) return 'text'
  return format.includes(blocksTextFormat(listStyle)) ? listStyle : 'text'
}

/** The format a text of this style is sent as. */
export function blocksTextFormat(style: BlocksTextStyle): 'text' | 'html' | 'markdown' {
  if (style === 'text') return 'text'
  return style === 'html' || style === 'html-table' ? 'html' : 'markdown'
}

/** One line: a row that breaks could start a line of its own, in a style where that means something. */
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** A row with its heading when it opens a section, and whether a blank line stands before it. */
interface PlacedRow {
  readonly row: SaidRow
  readonly heading?: string
  readonly apart: boolean
}

/** Every row with the section it stands in, in the order it was sent. */
interface SectionRow {
  readonly row: SaidRow
  readonly section: SaidSection
  readonly block: number
}

const sectionRows = (blocks: readonly NotificationBlock[]): readonly SectionRow[] =>
  saidSections(blocks).flatMap((own, block) =>
    own.flatMap((section) => section.rows.map((row) => ({ row, section, block }))),
  )

/** What a cut must not hide comes first, under the titles it was sent with. */
const urgentFirst = (rows: readonly SectionRow[]): readonly SectionRow[] => [
  ...rows.filter(({ row }) => row.urgency !== undefined),
  ...rows.filter(({ row }) => row.urgency === undefined),
]

/** A title is said again where its section goes on after another one. */
function placedRows(rows: readonly SectionRow[]): readonly PlacedRow[] {
  return rows.map(({ row, section, block }, at): PlacedRow => {
    const { title, detail, value, ...marks } = row
    const { heading } = section
    const before = rows[at - 1]
    const opens = before?.section !== section
    return {
      row: {
        ...marks,
        title: flat(title),
        ...(detail === undefined ? {} : { detail: flat(detail) }),
        ...(value === undefined ? {} : { value: flat(value) }),
      },
      ...(opens && heading !== undefined ? { heading: flat(heading) } : {}),
      apart:
        before !== undefined &&
        opens &&
        (heading !== undefined || before.section.heading !== undefined || before.block !== block),
    }
  })
}

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).length
const SIZES = {
  characters: (text: string): number => text.length,
  bytes: bytesOf,
  'json-bytes': (text: string): number => bytesOf(JSON.stringify(text)) - 2,
  shown: (text: string): number =>
    text.replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot);/g, '&').length,
} as const

function writtenRow(
  writer: StyleWriter,
  { row, heading, apart }: PlacedRow,
  first: boolean,
): string {
  return heading === undefined
    ? writer.row(row, { first, apart })
    : writer.heading(heading, apart) + writer.row(row, { first: false, apart: false })
}

/** `rowsLeftOut` of what follows the first `kept` rows, counted once for all of them. */
function leftCounter(rows: readonly SaidRow[], before: number): (kept: number) => number {
  const things = rows.map(({ remark }) => (remark === true ? 0 : 1))
  const after: number[] = [0]
  for (const thing of things.toReversed()) after.push((after.at(-1) ?? 0) + thing)
  return (kept) => {
    const counted = before + (after[rows.length - kept] ?? 0)
    return counted === 0 ? rows.length - kept : counted
  }
}

/**
 * The blocks as text, in the order they were sent when all of them fit. Else cut at a whole row, the
 * failed and urgent rows first, and closed with the true number of rows left out; the closing line is
 * inside the limit too.
 */
export function writeNotificationBlocks(
  blocks: readonly NotificationBlock[],
  options: BlocksTextOptions,
): BlocksText {
  const { max, unit, style = 'text', more = PLAIN_MORE, left: lost = 0 } = options
  // What the sender itself left out is no reason to change the order of what it sent.
  const own = saidSections(blocks)
    .flat()
    .reduce((sum, section) => sum + (section.left ?? 0), 0)
  const before = lost + own
  const writer = WRITERS[style]
  const words = moreWordsOf(more)
  const size = SIZES[unit ?? 'characters']
  const written = (rows: readonly PlacedRow[]): readonly string[] =>
    rows.map((row, at) => writtenRow(writer, row, at === 0))

  const sent = sectionRows(blocks)
  const ending = (left: number): string =>
    `${left === 0 ? '' : writer.closing(words(left))}${writer.close}`
  if (lost === 0 && sent.length > 0) {
    const whole = writer.open + written(placedRows(sent)).join('') + ending(own)
    if (size(whole) <= max) return { text: whole, left: own, cut: own > 0 }
  }

  const placed = placedRows(urgentFirst(sent))
  const leftAfter = leftCounter(
    placed.map(({ row }) => row),
    before,
  )
  const parts = written(placed)
  let used = size(writer.open)
  let fitting = 0
  for (const [at, part] of parts.entries()) {
    used += size(part)
    if (used > max) break
    if (used + size(ending(leftAfter(at + 1))) <= max) fitting = at + 1
  }
  if (fitting > 0) {
    const left = leftAfter(fitting)
    return {
      text: writer.open + parts.slice(0, fitting).join('') + ending(left),
      left,
      cut: left > 0,
    }
  }
  const [first] = placed
  if (first === undefined) return { text: '', left: before, cut: before > 0 }
  const left = leftAfter(1)
  const room = max - size(writer.open + ending(left))
  return {
    text: writer.open + cutRow(writer, first, room, size) + ending(left),
    left,
    cut: true,
  }
}

/** The most of a heading beside a first row that is cut. */
const CUT_HEADING_MAX = 60
/** A row cut shorter than this says less than its heading would cost. */
const CUT_ROW_MIN = 24

/** The first row alone is over the limit: it is said as far as it goes, for a message must say something. */
function cutRow(
  writer: StyleWriter,
  { row, heading }: PlacedRow,
  room: number,
  size: (text: string) => number,
): string {
  const { mark } = row
  const said = [row.title, row.detail, row.value]
    .filter((part) => part !== undefined)
    .join(' \u00B7 ')
  const written = (length: number, over: string | undefined): string =>
    writtenRow(
      writer,
      {
        row: {
          title: cutText(said, length),
          ...(mark === undefined ? {} : { mark }),
        },
        ...(over === undefined ? {} : { heading: over }),
        apart: false,
      },
      true,
    )
  const longest = (over: string | undefined): number => {
    let fits = 0
    let past = said.length + 1
    while (past - fits > 1) {
      const tried = Math.floor((fits + past) / 2)
      if (size(written(tried, over)) <= room) fits = tried
      else past = tried
    }
    return fits
  }
  const headings = heading === undefined ? [] : [cutText(heading, CUT_HEADING_MAX)]
  for (const over of headings) {
    const length = longest(over)
    if (length >= Math.min(CUT_ROW_MIN, said.length)) return written(length, over)
  }
  const length = longest(undefined)
  return length === 0 ? '' : written(length, undefined)
}

/** The blocks as plain text for the history and the app. */
export function notificationBlocksText(
  blocks: readonly NotificationBlock[],
  max: number = NOTIFICATION_BLOCKS_TEXT_MAX,
  more: string = PLAIN_MORE,
): string {
  return writeNotificationBlocks(blocks, { max, more }).text
}
