/** table — how a table of an answer is laid out, copied, read aloud and searched. Pure: the drawing is `TableBox`. */
import type { Side, TableBlock } from './blocks.js'
import { hasLink, parseInline, plainText } from './inline.js'

/** The size of the letters as drawn, and the air at each side of a cell. */
export interface Letters {
  readonly size: number
  readonly padding: number
}

export interface TableLayout {
  /** Wider than the room: it scrolls sideways. */
  readonly wide: boolean
  /** One for each column. */
  readonly widths: readonly number[]
}

/** A column is given at least this much of a long text, in letters' sizes, before the table counts as wide. */
const FIT_SIZES = 10
/** And in a wide table no more than this: the rest goes on under it. */
const WIDE_SIZES = 16
/** How much of the next column of a wide table is seen, beside its air. */
const PEEK_SIZES = 2
/** `widthOf` says up to this much more than what is drawn: air at the end of a column. */
const SPARE_AIR = 0.25
/** An amount, not a sentence that begins with one. */
const NUMBER = /^[~≈<>±+\-−]{0,2} ?[€$£¥]? ?\d/
const LONGEST_NUMBER = 16

export function cellText(cell: string): string {
  return plainText(parseInline(cell, false))
}

/** Read as one, such a row would keep its links from who cannot see them. */
export function linked(row: readonly string[]): boolean {
  return row.some((cell) => hasLink(parseInline(cell, false)))
}

/** The side of each column: as the answer says, else numbers to the right. The first column names the row. */
export function sidesOf({ head, align, rows }: TableBlock): readonly Side[] {
  return head.map((_, column) => {
    const said = align[column] ?? null
    if (said !== null) return said
    const cells = rows.map((row) => cellText(row[column] ?? '')).filter((text) => text !== '')
    const numbers = cells.every((text) => NUMBER.test(text) && text.length <= LONGEST_NUMBER)
    return column > 0 && cells.length > 0 && numbers ? 'right' : 'left'
  })
}

/** Rather too wide than too narrow: a word cut in two is worse than some air. In letters' sizes. */
function widthOf(text: string): number {
  let width = 0
  for (const char of text) {
    if (/[ilj.,:;'’|!()\s]/.test(char)) width += 0.36
    else if (/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\ufe30-\uffdc]/.test(char)) width += 1.05
    else if (char.length > 1) width += 1.3
    else width += /[A-Zmw@%]/.test(char) ? 0.82 : 0.6
  }
  return width
}

/** So that the edge of the box cuts a column, never the air between two: nobody would know there is more. */
function peeking(
  widths: readonly number[],
  least: readonly number[],
  room: number,
  { size, padding }: Letters,
): readonly number[] {
  const peek = padding + PEEK_SIZES * size
  const air = (width: number): number => padding + SPARE_AIR * (width - 2 * padding)
  let edge = 0
  let end = 0
  let seen = 0
  let sum = 0
  widths.slice(0, -1).forEach((width, column) => {
    sum += width
    if (sum <= room - peek || sum >= room + air(width)) return
    edge = sum
    end = air(width)
    seen = column + 1
  })
  if (seen === 0) return widths
  const over = edge - (room - peek)
  const spare = widths.map((width, column) =>
    column < seen ? Math.max(0, width - (least[column] ?? width)) : 0,
  )
  const all = spare.reduce((total, width) => total + width, 0)
  if (all >= over) return widths.map((width, column) => width - (over * (spare[column] ?? 0)) / all)
  // No word is broken for it: the last column in sight is the one that is cut.
  const more = (room + end + PEEK_SIZES * size - edge) / Math.max(1, seen - 1)
  return widths.map((width, column) => (column < seen - 1 ? width + more : width))
}

export function layoutOf(table: TableBlock, room: number, letters: Letters): TableLayout {
  const { size, padding } = letters
  const texts = table.head.map((title, column) =>
    [title, ...table.rows.map((row) => row[column] ?? '')].map(cellText),
  )
  const longest = (cells: readonly string[]): number => Math.max(1, ...cells.map(widthOf))
  const natural = texts.map(longest)
  const upTo = (sizes: number): readonly number[] =>
    natural.map((width) => Math.ceil(Math.min(width, sizes) * size) + 2 * padding)
  const least = upTo(FIT_SIZES)
  const spare = room - least.reduce((sum, width) => sum + width, 0)
  if (spare < 0) {
    const words = texts.map((cells) => longest(cells.flatMap((cell) => cell.split(/\s+/))))
    const whole = words.map((width) => Math.ceil(width * size) + 2 * padding)
    return { wide: true, widths: peeking(upTo(WIDE_SIZES), whole, room, letters) }
  }
  const all = natural.reduce((sum, width) => sum + width, 0)
  return {
    wide: false,
    widths: least.map((width, column) => width + (spare * (natural[column] ?? 0)) / all),
  }
}

const oneLine = (cell: string): string => cellText(cell).replace(/\s+/g, ' ')

/** As a spreadsheet takes it. */
export function tableAsText({ head, rows }: TableBlock): string {
  return [head, ...rows].map((row) => row.map(oneLine).join('\t')).join('\n')
}

/** "Column: value" for each value there is. */
export function spokenRow(head: readonly string[], row: readonly string[]): string {
  return row
    .map((cell, column) => ({ name: oneLine(head[column] ?? ''), value: oneLine(cell) }))
    .filter(({ value }) => value !== '')
    .map(({ name, value }) => (name === '' ? value : `${name}: ${value}`))
    .join(', ')
}

/** The cells as they are written. */
export interface RowLines {
  readonly title: string
  readonly lines: readonly (readonly string[])[]
}

const VALUES_A_LINE = 3

/** One row of the opened table: what names it, and the other values, three columns a line. */
export function linesOf(row: readonly string[]): RowLines {
  const written = (cell: string): boolean => oneLine(cell) !== ''
  const named = Math.max(0, row.findIndex(written))
  const others = row.slice(named + 1)
  const lines: (readonly string[])[] = []
  for (let from = 0; from < others.length; from += VALUES_A_LINE) {
    const line = others.slice(from, from + VALUES_A_LINE).filter(written)
    if (line.length > 0) lines.push(line)
  }
  return { title: row[named] ?? '', lines }
}

/** Without capitals and accents. */
function simple(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function findRows({ rows }: TableBlock, search: string): readonly (readonly string[])[] {
  const wanted = simple(search.trim())
  return wanted === ''
    ? rows
    : rows.filter((row) => row.some((cell) => simple(oneLine(cell)).includes(wanted)))
}
