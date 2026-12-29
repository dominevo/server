/**
 * A coming day as a notification says it (planning#1740): in words, with its date in brackets, up to
 * six days ahead. Further ahead, and for a day that is over, the caller keeps its own date.
 *
 * Days are counted between calendar dates, never as hours: a day the clocks change on has 23 or 25.
 * `today` is the day the notification is READ on: one handed over ahead counts from when it is due.
 *
 * The words are the platform's own (`Intl`), so every language the hub speaks has them and none is a
 * catalog entry that can be missing.
 */
import { zonedDayOf } from '../time/zoned-clock.js'

const DAY_MS = 86_400_000
/** Seven days ahead is the same weekday as today: a date is clearer. */
const LAST_DAY_IN_WORDS = 6

export interface ComingDay {
  /** 0 = today, 1 = tomorrow. */
  readonly daysAhead: number
  /** Inside a sentence: "tomorrow (Wed, Dec 30)". */
  readonly text: string
  /** The same at the start of a line: "Tomorrow (Wed, Dec 30)". */
  readonly heading: string
}

/** The calendar date (`YYYY-MM-DD`) a moment falls on; no zone = the one of this process. */
export function calendarDate(atMs: number, timeZone?: string): string {
  const { year, month, day } = zonedDayOf(atMs, timeZone)
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${String(year)}-${two(month)}-${two(day)}`
}

function utcMidnight(date: string): number {
  const [year = Number.NaN, month = Number.NaN, day = Number.NaN] = date.split('-').map(Number)
  return Date.UTC(year, month - 1, day)
}

/** `day` seen from `today`, both `YYYY-MM-DD`; `null` when it is over, a week ahead or no date. */
export function comingDay(locale: string, day: string, today: string): ComingDay | null {
  const atMs = utcMidnight(day)
  const daysAhead = (atMs - utcMidnight(today)) / DAY_MS
  if (!(daysAhead >= 0 && daysAhead <= LAST_DAY_IN_WORDS)) return null
  // "auto" says today and tomorrow, and in some languages has a word for the day after: not wanted.
  const words = new Intl.RelativeTimeFormat(locale, { numeric: daysAhead < 2 ? 'auto' : 'always' })
  const date = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(atMs)
  const text = `${words.format(daysAhead, 'day')} (${date})`
  return {
    daysAhead,
    text,
    heading: `${text.slice(0, 1).toLocaleUpperCase(locale)}${text.slice(1)}`,
  }
}
