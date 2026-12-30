/** The calendars of the hub and what is on them, for who may read them. */
import type { CalendarEntry, CalendarEvent } from '@dominevo/types'
import { AGENDA_DAYS, midnight } from '../model/agenda'
import { useDashboardHost } from './host'
import { useWidgetRead, type WidgetRead } from './widget-read'

const CALENDARS_READ_MS = 5 * 60_000

export function useCalendars(): WidgetRead<readonly CalendarEntry[]> {
  const client = useDashboardHost().useHub()
  return useWidgetRead({
    key: ['calendars'],
    read: () => client.calendarsRead.listCalendars.query(),
    everyMs: CALENDARS_READ_MS,
  })
}

/** The next events, of every calendar when none is chosen. */
export function useNextEvents(
  calendarIds: readonly string[],
  now: number,
): WidgetRead<readonly CalendarEvent[]> {
  const client = useDashboardHost().useHub()
  const startMs = midnight(now)
  return useWidgetRead({
    key: ['calendar-events', startMs, ...calendarIds],
    read: () =>
      client.calendarsRead.listEvents.query({
        startMs,
        endMs: midnight(now, AGENDA_DAYS),
        ...(calendarIds.length > 0 && { calendarIds: [...calendarIds] }),
      }),
    everyMs: CALENDARS_READ_MS,
  })
}
