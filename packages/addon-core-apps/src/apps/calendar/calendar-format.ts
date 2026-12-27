/**
 * calendar-format — the words and numbers the Calendar app prints for a date, in the app's language
 * (`locale` comes from `useDateLocale`). Pure: the locale is a parameter.
 */
import { startOfDay, weekDays } from './calendar-dates.js'
import { eventLocalSpan, lastDayOf } from './calendar-layout.js'
import type { CalendarEvent, CalendarView } from './calendar-types.js'

const cache = new Map<string, Intl.DateTimeFormat>()

/** A formatter per locale and options, made once. */
export function dateFormat(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let fmt = cache.get(key)
  if (fmt === undefined) {
    fmt = new Intl.DateTimeFormat(locale, options)
    cache.set(key, fmt)
  }
  return fmt
}

/** "December 2026". */
export function monthTitle(ms: number, locale: string): string {
  return dateFormat(locale, { month: 'long', year: 'numeric' }).format(ms)
}

/** "Sunday, Dec 20". */
export function dayTitle(ms: number, locale: string): string {
  return dateFormat(locale, { weekday: 'long', month: 'short', day: 'numeric' }).format(ms)
}

/** "Tue, Dec 22". */
export function shortDayTitle(ms: number, locale: string): string {
  return dateFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }).format(ms)
}

/** "Tuesday, December 22". */
export function longDayTitle(ms: number, locale: string): string {
  return dateFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' }).format(ms)
}

/** "09:00" in the locale's clock. */
export function clockLabel(ms: number, locale: string): string {
  return dateFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(ms)
}

/** The label of an hour of the day on the time grid ("09:00", "9 AM"). */
export function hourLabel(hour: number, locale: string): string {
  return dateFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
    new Date(2000, 0, 1, hour),
  )
}

/** The weekday letter of a day ("M"). */
export function weekdayLetter(ms: number, locale: string): string {
  return dateFormat(locale, { weekday: 'narrow' }).format(ms)
}

/** "Dec 14 – 20", "Dec 28 – Jan 3", "Dec 28, 2026 – Jan 3, 2027" for the week containing `ms`. */
export function weekTitle(ms: number, locale: string): string {
  const days = weekDays(ms)
  const first = new Date(days[0] ?? ms)
  const last = new Date(days[6] ?? ms)
  const dash = ' – '
  if (first.getFullYear() !== last.getFullYear()) {
    const withYear = dateFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' })
    return `${withYear.format(first)}${dash}${withYear.format(last)}`
  }
  const monthDay = dateFormat(locale, { month: 'short', day: 'numeric' })
  if (first.getMonth() !== last.getMonth())
    return `${monthDay.format(first)}${dash}${monthDay.format(last)}`
  return `${monthDay.format(first)}${dash}${dateFormat(locale, { day: 'numeric' }).format(last)}`
}

/** The title of the page for a view and its anchor day. */
export function viewTitle(view: CalendarView, anchorMs: number, locale: string): string {
  switch (view) {
    case 'month':
      return monthTitle(anchorMs, locale)
    case 'week':
      return weekTitle(anchorMs, locale)
    case 'day':
      return dayTitle(anchorMs, locale)
  }
}

/** "09:00 – 10:00" of a timed event, `null` for an all-day one. A timed event that crosses days names the end day. */
export function timeRange(ev: CalendarEvent, locale: string): string | null {
  if (ev.allDay === true) return null
  const start = clockLabel(ev.startMs, locale)
  const end = clockLabel(ev.endMs, locale)
  return startOfDay(ev.startMs) === startOfDay(Math.max(ev.startMs, ev.endMs - 1))
    ? `${start} – ${end}`
    : `${start} – ${shortDayTitle(ev.endMs, locale)} ${end}`
}

/** The date line of the detail sheet: one day, or "Tuesday, Dec 22 – Thu, Dec 24" for a run of days. */
export function eventDateLine(ev: CalendarEvent, locale: string): string {
  const first = eventLocalSpan(ev).startMs
  const last = lastDayOf(ev)
  if (last === startOfDay(first)) return longDayTitle(first, locale)
  return `${shortDayTitle(first, locale)} – ${shortDayTitle(last, locale)}`
}
