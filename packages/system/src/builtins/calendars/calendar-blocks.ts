/**
 * Calendar events as the blocks a notification draws (planning#1607): a section is a day, a row an
 * event, with its hours (or "all day") at the end and the colour the person gives its calendar.
 */
import type {
  CalendarColor,
  CalendarEvent,
  Locale,
  NotificationBlocks,
  NotificationListRow,
} from '@dominevo/types'
import { fitNotificationList } from '@dominevo/types'
import { calendarText } from './calendar-texts.js'

export type CalendarColorOf = (calendarId: string) => CalendarColor

/** What a drawn event is made of: a calendar event, or the copy of one a reminder keeps. */
export type DrawnEvent = Pick<
  CalendarEvent,
  'calendarId' | 'title' | 'startMs' | 'endMs' | 'allDay' | 'location'
> & {
  /** The event in one line, for a closed notification whose title is already the event's. */
  readonly brief?: string
}

export interface DrawnDay {
  readonly heading: string
  /** Beside the heading. Absent = no number: one event needs none. */
  readonly count?: number
  /** Where the day begins and ends. Absent = every event starts in it. */
  readonly span?: { readonly startMs: number; readonly endMs: number }
  readonly events: readonly DrawnEvent[]
}

export interface DayDrawing {
  readonly locale: Locale
  readonly colorOf: CalendarColorOf
  /** Absent = the hub's own. */
  readonly timeZone?: string
}

const DAY_MS = 86_400_000

/**
 * The hours of an event as its day sees them. One that began on an earlier day takes the whole of
 * this one, or its first hours; one that ends days later names the day it ends.
 */
function hoursOf(event: DrawnEvent, day: DrawnDay, { locale, timeZone }: DayDrawing): string {
  const zone = timeZone === undefined ? {} : { timeZone }
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', ...zone })
  const { startMs, endMs } = event
  if (day.span !== undefined && startMs < day.span.startMs) {
    if (endMs >= day.span.endMs) return calendarText(locale, 'allDay')
    return `\u2013${clock.format(endMs)}`
  }
  const end =
    endMs - startMs < DAY_MS
      ? clock
      : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...zone })
  return `${clock.format(startMs)}\u2013${end.format(endMs)}`
}

function rowOf(event: DrawnEvent, day: DrawnDay, drawing: DayDrawing): NotificationListRow {
  const { locale, colorOf } = drawing
  return {
    // The row is kept for an event its owner gave no name: it is still in the day.
    title: event.title.trim() === '' ? calendarText(locale, 'untitled') : event.title,
    ...(event.location === undefined ? {} : { detail: event.location }),
    value: event.allDay === true ? calendarText(locale, 'allDay') : hoursOf(event, day, drawing),
    color: colorOf(event.calendarId),
    ...(event.brief === undefined ? {} : { brief: event.brief }),
  }
}

/** The days as one list, or `undefined` when there is no event to draw. */
export function calendarDayBlocks(
  days: readonly DrawnDay[],
  drawing: DayDrawing,
): NotificationBlocks | undefined {
  const list = fitNotificationList({
    kind: 'list',
    sections: days.map((day) => ({
      title: `${day.heading.slice(0, 1).toLocaleUpperCase(drawing.locale)}${day.heading.slice(1)}`,
      ...(day.count === undefined ? {} : { count: day.count }),
      rows: day.events.map((event) => rowOf(event, day, drawing)),
    })),
  })
  return list === undefined ? undefined : [list]
}
