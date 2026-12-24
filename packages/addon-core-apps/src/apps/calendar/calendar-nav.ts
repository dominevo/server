/**
 * calendar-nav — what each view shows, how it steps, and the window the app asks the hub for. Pure.
 */
import { addDays, addMonths, monthGridSpan, startOfDay, startOfWeek } from './calendar-dates.js'
import type { CalendarView } from './calendar-types.js'

/** How far ahead the agenda reads. */
export const AGENDA_DAYS = 60

export interface DayRange {
  readonly firstDayMs: number
  /** Local midnight AFTER the last day shown. */
  readonly endDayMs: number
}

/** The days a view draws around its anchor day. */
export function visibleRange(view: CalendarView, anchorMs: number): DayRange {
  const day = startOfDay(anchorMs)
  switch (view) {
    case 'month': {
      const span = monthGridSpan(anchorMs)
      return { firstDayMs: span.firstDayMs, endDayMs: addDays(span.lastDayMs, 1) }
    }
    case 'week': {
      const monday = startOfWeek(anchorMs)
      return { firstDayMs: monday, endDayMs: addDays(monday, 7) }
    }
    case 'day':
      return { firstDayMs: day, endDayMs: addDays(day, 1) }
  }
}

/** The days the Agenda section lists: from the given day on, `windows` times its window of days. */
export function agendaRange(fromMs: number, windows = 1): DayRange {
  const day = startOfDay(fromMs)
  return { firstDayMs: day, endDayMs: addDays(day, AGENDA_DAYS * windows) }
}

/** The window asked of the hub: the visible days with a day of slack each side (all-day events are UTC dates). */
export function fetchWindow(range: DayRange): { readonly startMs: number; readonly endMs: number } {
  return { startMs: addDays(range.firstDayMs, -1), endMs: addDays(range.endDayMs, 1) }
}

/** The anchor after a previous / next step: a month, a week or a day. */
export function stepAnchor(view: CalendarView, anchorMs: number, direction: -1 | 1): number {
  switch (view) {
    case 'month':
      return addMonths(anchorMs, direction)
    case 'week':
      return addDays(anchorMs, direction * 7)
    case 'day':
      return addDays(anchorMs, direction)
  }
}
