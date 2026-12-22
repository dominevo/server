/**
 * calendar-dates — local calendar arithmetic of the Calendar app, pure.
 *
 * Every day is a LOCAL midnight epoch, built with the Date constructor and never by adding 24 h, so a
 * DST day keeps its wall-clock hours. Weeks start on Monday and are numbered the ISO 8601 way (week 1
 * holds the year's first Thursday), which is what a month grid prints at its left edge.
 */

/** Local midnight of the day containing `ms`. */
export function startOfDay(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** The local midnight `days` calendar days away (negative goes back). */
export function addDays(dayMs: number, days: number): number {
  const d = new Date(dayMs)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

/** The first of the month `months` away from the month of `ms`, at local midnight. */
export function addMonths(ms: number, months: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth() + months, 1).getTime()
}

export function startOfMonth(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
}

/** Monday of the week containing `ms`, at local midnight. */
export function startOfWeek(ms: number): number {
  const d = new Date(ms)
  const sinceMonday = (d.getDay() + 6) % 7
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - sinceMonday).getTime()
}

export function isSameDay(a: number, b: number): boolean {
  return startOfDay(a) === startOfDay(b)
}

/** The seven local midnights Monday..Sunday of the week containing `ms`. */
export function weekDays(ms: number): readonly number[] {
  const monday = startOfWeek(ms)
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

export interface IsoWeek {
  /** The ISO week-numbering year: 2026-12-31 may be week 53 of 2026, 2027-01-01 too. */
  readonly isoYear: number
  /** 1..53. */
  readonly week: number
}

/**
 * The ISO 8601 week of the local day containing `ms`. The week belongs to the year that holds its
 * Thursday, so 2021-01-01 is week 53 of 2020 and 2024-12-30 is week 1 of 2025. Computed on the date's
 * parts in UTC so no DST shift can move a day.
 */
export function isoWeekOf(ms: number): IsoWeek {
  const d = new Date(ms)
  const day = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const weekday = (new Date(day).getUTCDay() + 6) % 7
  const thursday = day + (3 - weekday) * 86_400_000
  const isoYear = new Date(thursday).getUTCFullYear()
  const jan1 = Date.UTC(isoYear, 0, 1)
  return { isoYear, week: Math.floor((thursday - jan1) / (7 * 86_400_000)) + 1 }
}

export interface MonthCell {
  /** Local midnight of the cell's day. */
  readonly dayMs: number
  /** False for the leading and trailing days of a neighbouring month. */
  readonly inMonth: boolean
}

export interface MonthWeek {
  readonly isoWeek: IsoWeek
  readonly days: readonly MonthCell[]
}

/** The weeks that show the month of `ms`: Monday-first rows of seven, as many rows as the month needs (4..6). */
export function monthGrid(ms: number): readonly MonthWeek[] {
  const first = startOfMonth(ms)
  const month = new Date(first).getMonth()
  const gridStart = startOfWeek(first)
  const daysInMonth = new Date(new Date(first).getFullYear(), month + 1, 0).getDate()
  const lead = (new Date(first).getDay() + 6) % 7
  const rows = Math.ceil((lead + daysInMonth) / 7)
  return Array.from({ length: rows }, (_, row) => {
    const days = Array.from({ length: 7 }, (_, col): MonthCell => {
      const dayMs = addDays(gridStart, row * 7 + col)
      return { dayMs, inMonth: new Date(dayMs).getMonth() === month }
    })
    // The ISO week of a row is the week of its Thursday, which always sits in the row.
    const thursday = days[3]?.dayMs ?? gridStart
    return { isoWeek: isoWeekOf(thursday), days }
  })
}

/** First and last local midnight a month grid draws (the last is inclusive). */
export function monthGridSpan(ms: number): { readonly firstDayMs: number; readonly lastDayMs: number } {
  const weeks = monthGrid(ms)
  const first = weeks[0]?.days[0]?.dayMs ?? startOfMonth(ms)
  const last = weeks[weeks.length - 1]?.days[6]?.dayMs ?? first
  return { firstDayMs: first, lastDayMs: last }
}

/** Minutes since local midnight of `dayMs` for the wall-clock time of `ms` (0..1439). */
export function wallClockMinutes(ms: number): number {
  const d = new Date(ms)
  return d.getHours() * 60 + d.getMinutes()
}
