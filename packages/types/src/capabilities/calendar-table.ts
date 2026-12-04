import { z } from 'zod'

/**
 * Imported calendar tables: the pure half of "import a CSV / Excel file as a calendar".
 *
 * The browser reads the file (bytes never cross a capability) and hands a table of strings to
 * {@link parseCalendarTable}, which maps the header and the cells to typed rows plus per-line
 * errors. {@link parseCsvText} turns CSV text into such a table. Both are pure and shared by the
 * admin UI and any other caller.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const TITLE_MAX = 200
const NOTE_MAX = 1000
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/** One row of an imported calendar, as the `importCalendarEvents` method takes it. */
export const ImportedCalendarRowSchema = z.object({
  /** Calendar date, `YYYY-MM-DD`. */
  date: z.string().regex(DATE_PATTERN, 'expected YYYY-MM-DD'),
  title: z.string().min(1).max(TITLE_MAX),
  /** Start time `HH:MM` (hub local time); absent means an all-day event. */
  time: z.string().regex(TIME_PATTERN, 'expected HH:MM').optional(),
  /** End time `HH:MM`; absent means one hour after `time`. */
  endTime: z.string().regex(TIME_PATTERN, 'expected HH:MM').optional(),
  description: z.string().max(NOTE_MAX).optional(),
  location: z.string().max(NOTE_MAX).optional(),
})
export type ImportedCalendarRow = z.infer<typeof ImportedCalendarRowSchema>

/** A line of the table that could not become a row. `line` is 1-based, as the operator sees it. */
export const CalendarTableErrorSchema = z.object({
  line: z.number().int().min(1),
  reason: z.string(),
})
export type CalendarTableError = z.infer<typeof CalendarTableErrorSchema>

export interface ParsedCalendarTable {
  readonly rows: readonly ImportedCalendarRow[]
  readonly errors: readonly CalendarTableError[]
}

type CalendarColumn = 'date' | 'title' | 'time' | 'endTime' | 'description' | 'location'

const HEADER_ALIASES: Readonly<Record<CalendarColumn, readonly string[]>> = {
  date: ['data', 'date', 'giorno'],
  title: ['titolo', 'title', 'tipo', 'type', 'evento', 'rifiuto'],
  time: ['ora', 'time', 'inizio', 'start'],
  endTime: ['ora fine', 'fine', 'end'],
  description: ['note', 'descrizione', 'description'],
  location: ['luogo', 'location', 'indirizzo'],
}

const COLUMNS: readonly CalendarColumn[] = [
  'date',
  'title',
  'time',
  'endTime',
  'description',
  'location',
]

function normalizeHeader(cell: string): string {
  return cell.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function columnOf(cell: string): CalendarColumn | undefined {
  const key = normalizeHeader(cell)
  return COLUMNS.find((column) => HEADER_ALIASES[column].includes(key))
}

function isRealDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0')
}

/** `YYYY-MM-DD`, `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY` (a 2-digit year is 20xx) to `YYYY-MM-DD`. */
function normalizeDate(raw: string): string | undefined {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw)
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(raw)
  let year: number
  let month: number
  let day: number
  if (iso !== null) {
    year = Number(iso[1])
    month = Number(iso[2])
    day = Number(iso[3])
  } else if (dmy !== null) {
    day = Number(dmy[1])
    month = Number(dmy[2])
    const y = dmy[3] ?? ''
    year = y.length === 2 ? 2000 + Number(y) : Number(y)
  } else {
    return undefined
  }
  if (!isRealDate(year, month, day)) return undefined
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

/** `H:MM`, `HH:MM`, `HH.MM`, optionally with seconds, to `HH:MM`. */
function normalizeTime(raw: string): string | undefined {
  const m = /^(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?$/.exec(raw)
  if (m === null) return undefined
  const hours = Number(m[1])
  const minutes = Number(m[2])
  if (hours > 23 || minutes > 59) return undefined
  return `${pad(hours, 2)}:${pad(minutes, 2)}`
}

function isBlankLine(line: readonly string[]): boolean {
  return line.every((cell) => cell.trim() === '')
}

const REQUIRED_COLUMNS: readonly CalendarColumn[] = ['date', 'title']

/**
 * Map a table (first non-empty line is the header) to rows and per-line errors. Header names are
 * matched case- and accent-insensitively, Italian and English. A date and a title column are
 * required; empty lines are skipped; a bad line is reported with its 1-based line number and does
 * not stop the others.
 */
export function parseCalendarTable(table: readonly (readonly string[])[]): ParsedCalendarTable {
  const headerIndex = table.findIndex((line) => !isBlankLine(line))
  if (headerIndex < 0) return { rows: [], errors: [{ line: 1, reason: 'the table is empty' }] }
  const header = table[headerIndex] ?? []
  const at = new Map<CalendarColumn, number>()
  header.forEach((cell, index) => {
    const column = columnOf(cell)
    if (column !== undefined && !at.has(column)) at.set(column, index)
  })
  const missing = REQUIRED_COLUMNS.filter((column) => !at.has(column))
  if (missing.length > 0) {
    return {
      rows: [],
      errors: [
        {
          line: headerIndex + 1,
          reason: `missing column: ${missing.map((c) => HEADER_ALIASES[c].join('/')).join('; ')}`,
        },
      ],
    }
  }
  const cell = (line: readonly string[], column: CalendarColumn): string => {
    const index = at.get(column)
    return index === undefined ? '' : (line[index] ?? '').trim()
  }
  const rows: ImportedCalendarRow[] = []
  const errors: CalendarTableError[] = []
  for (let i = headerIndex + 1; i < table.length; i += 1) {
    const line = table[i] ?? []
    if (isBlankLine(line)) continue
    const lineNo = i + 1
    const date = normalizeDate(cell(line, 'date'))
    if (date === undefined) {
      errors.push({ line: lineNo, reason: `invalid date '${cell(line, 'date')}'` })
      continue
    }
    const title = cell(line, 'title')
    if (title === '') {
      errors.push({ line: lineNo, reason: 'missing title' })
      continue
    }
    if (title.length > TITLE_MAX) {
      errors.push({ line: lineNo, reason: `title longer than ${TITLE_MAX} characters` })
      continue
    }
    const rawTime = cell(line, 'time')
    const rawEnd = cell(line, 'endTime')
    const time = rawTime === '' ? undefined : normalizeTime(rawTime)
    if (rawTime !== '' && time === undefined) {
      errors.push({ line: lineNo, reason: `invalid time '${rawTime}'` })
      continue
    }
    const endTime = rawEnd === '' ? undefined : normalizeTime(rawEnd)
    if (rawEnd !== '' && endTime === undefined) {
      errors.push({ line: lineNo, reason: `invalid end time '${rawEnd}'` })
      continue
    }
    const description = cell(line, 'description')
    const location = cell(line, 'location')
    if (description.length > NOTE_MAX) {
      errors.push({ line: lineNo, reason: `description longer than ${NOTE_MAX} characters` })
      continue
    }
    if (location.length > NOTE_MAX) {
      errors.push({ line: lineNo, reason: `location longer than ${NOTE_MAX} characters` })
      continue
    }
    rows.push({
      date,
      title,
      ...(time !== undefined ? { time } : {}),
      ...(endTime !== undefined ? { endTime } : {}),
      ...(description !== '' ? { description } : {}),
      ...(location !== '' ? { location } : {}),
    })
  }
  return { rows, errors }
}

/** The delimiter of a CSV text: whichever of `,` and `;` the first line holds more of outside quotes. */
function detectDelimiter(text: string): ',' | ';' {
  let commas = 0
  let semicolons = 0
  let quoted = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) break
    else if (!quoted && ch === ',') commas += 1
    else if (!quoted && ch === ';') semicolons += 1
  }
  return semicolons > commas ? ';' : ','
}

/**
 * Parse CSV text (RFC 4180 quotes, CRLF or LF, a leading BOM) into a table of strings. The
 * delimiter, `,` or `;`, is detected from the first line. Empty lines stay in the table so a
 * line number counts the file's lines; {@link parseCalendarTable} skips them.
 */
export function parseCsvText(text: string): string[][] {
  const source = text.startsWith('﻿') ? text.slice(1) : text
  const delimiter = detectDelimiter(source)
  const table: string[][] = []
  let line: string[] = []
  let field = ''
  let quoted = false
  let pending = false
  const endField = (): void => {
    line.push(field)
    field = ''
  }
  const endLine = (): void => {
    endField()
    table.push(line)
    line = []
    pending = false
  }
  for (let i = 0; i < source.length; i += 1) {
    const ch = source.charAt(i)
    if (quoted) {
      if (ch === '"') {
        if (source.charAt(i + 1) === '"') {
          field += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      quoted = true
      pending = true
    } else if (ch === delimiter) {
      endField()
      pending = true
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && source.charAt(i + 1) === '\n') i += 1
      endLine()
    } else {
      field += ch
      pending = true
    }
  }
  if (pending || field !== '' || line.length > 0) endLine()
  return table
}
