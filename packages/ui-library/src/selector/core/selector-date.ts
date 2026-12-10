/**
 * The date model of `kind="date" | "datetime"`: pure local-calendar maths
 * over epoch milliseconds, shared by every renderer. A value is the start of
 * a local day (date) or an instant (datetime); names of months and weekdays
 * come from the renderer's locale, never from here.
 */

export interface SelectorDateBounds {
  readonly minMs?: number
  readonly maxMs?: number
}

export interface SelectorDayCell {
  /** Start of that local day. */
  readonly ms: number
  readonly day: number
  /** False for the leading / trailing days of a neighbouring month. */
  readonly inMonth: boolean
  readonly enabled: boolean
}

export function startOfDay(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export function isSameDay(a: number, b: number): boolean {
  return startOfDay(a) === startOfDay(b)
}

/** Is any instant of this local day inside the bounds? */
export function isDayEnabled(dayMs: number, bounds: SelectorDateBounds): boolean {
  const start = startOfDay(dayMs)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  if (bounds.minMs !== undefined && end.getTime() <= bounds.minMs) return false
  if (bounds.maxMs !== undefined && start > bounds.maxMs) return false
  return true
}

/** Is any day of this month (0-11) inside the bounds? */
export function isMonthEnabled(year: number, month: number, bounds: SelectorDateBounds): boolean {
  const first = new Date(year, month, 1).getTime()
  const last = new Date(year, month + 1, 0).getTime()
  return (
    isDayEnabled(first, bounds) || isDayEnabled(last, bounds) || monthStraddles(first, last, bounds)
  )
}

function monthStraddles(first: number, last: number, bounds: SelectorDateBounds): boolean {
  return (
    bounds.minMs !== undefined &&
    bounds.maxMs !== undefined &&
    bounds.minMs >= first &&
    bounds.maxMs <= last
  )
}

/**
 * The weeks of a month as rows of seven cells, starting on `weekStart`
 * (0 Sunday … 6 Saturday; default Monday). Always whole weeks.
 */
export function monthGrid(
  year: number,
  month: number,
  bounds: SelectorDateBounds = {},
  weekStart = 1,
): readonly (readonly SelectorDayCell[])[] {
  const first = new Date(year, month, 1)
  const lead = (first.getDay() - weekStart + 7) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const weeks = Math.ceil((lead + daysInMonth) / 7)
  const rows: SelectorDayCell[][] = []
  for (let w = 0; w < weeks; w += 1) {
    const row: SelectorDayCell[] = []
    for (let c = 0; c < 7; c += 1) {
      const cell = new Date(year, month, 1 - lead + w * 7 + c)
      const ms = cell.getTime()
      row.push({
        ms,
        day: cell.getDate(),
        inMonth: cell.getMonth() === month,
        enabled: isDayEnabled(ms, bounds),
      })
    }
    rows.push(row)
  }
  return rows
}

/** Move a (year, month) pair by whole months. */
export function shiftMonth(
  year: number,
  month: number,
  by: number,
): { readonly year: number; readonly month: number } {
  const d = new Date(year, month + by, 1)
  return { year: d.getFullYear(), month: d.getMonth() }
}

/** Replace the time of day of an instant, keeping its local date. */
export function withTime(ms: number, hours: number, minutes: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hours, minutes).getTime()
}

/** Clamp an instant into the bounds. */
export function clampToBounds(ms: number, bounds: SelectorDateBounds): number {
  const lo = bounds.minMs !== undefined ? Math.max(ms, bounds.minMs) : ms
  return bounds.maxMs !== undefined ? Math.min(lo, bounds.maxMs) : lo
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** `YYYY-MM-DD` of the local day of an instant: the shape of a native date input. */
export function formatDateInputValue(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** `YYYY-MM-DDTHH:mm` of an instant on the local clock: the shape of a native datetime-local input. */
export function formatDateTimeInputValue(ms: number): string {
  const d = new Date(ms)
  return `${formatDateInputValue(ms)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

const TYPED_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/
const TYPED_DATETIME = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::\d{2})?$/

function fromParts(y: number, mo: number, d: number, h: number, mi: number): number | null {
  const date = new Date(y, mo - 1, d, h, mi)
  const exact =
    date.getFullYear() === y &&
    date.getMonth() === mo - 1 &&
    date.getDate() === d &&
    date.getHours() === h &&
    date.getMinutes() === mi
  return exact ? date.getTime() : null
}

/** The start of the local day typed as `YYYY-MM-DD`, or null when it is not a real date. */
export function parseDateInputValue(text: string): number | null {
  const m = TYPED_DATE.exec(text.trim())
  if (m === null) return null
  return fromParts(Number(m[1]), Number(m[2]), Number(m[3]), 0, 0)
}

/** The instant typed as `YYYY-MM-DDTHH:mm` (a space may replace the T), local clock; null when it is not a real one. */
export function parseDateTimeInputValue(text: string): number | null {
  const m = TYPED_DATETIME.exec(text.trim())
  if (m === null) return null
  return fromParts(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]))
}

/** Is an instant inside the bounds? */
export function isWithinBounds(ms: number, bounds: SelectorDateBounds): boolean {
  return (
    (bounds.minMs === undefined || ms >= bounds.minMs) &&
    (bounds.maxMs === undefined || ms <= bounds.maxMs)
  )
}
