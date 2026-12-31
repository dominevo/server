/** What an agenda lists: what is still to end, day by day on the clock of this screen. Pure. */
import { type CalendarEntry, type CalendarEvent, calendarEventLocalSpan } from '@dominevo/types'

/** How far an agenda looks. */
export const AGENDA_DAYS = 14

export interface AgendaItem {
  readonly id: string
  readonly title: string
  /** `allDay`, or it began before this day: it has no time to say. */
  readonly when: { readonly startMs: number } | 'all-day' | 'running'
  readonly calendarId: string
}

export interface AgendaDay {
  /** Its midnight. */
  readonly dayMs: number
  readonly items: readonly AgendaItem[]
}

/** Midnight, `days` days after the day of `ms`. */
export function midnight(ms: number, days = 0): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime()
}

interface Placed {
  readonly dayMs: number
  readonly startMs: number
  readonly item: AgendaItem
}

function placed(event: CalendarEvent, now: number): Placed | null {
  const { startMs, endMs } = calendarEventLocalSpan(event)
  // One without a length has not passed until it starts.
  if (Math.max(endMs, startMs + 1) <= now) return null
  const today = midnight(now)
  const dayMs = Math.max(today, midnight(startMs))
  const allDay = event.allDay === true
  const when = allDay ? 'all-day' : startMs < today ? 'running' : { startMs }
  const { id, title, calendarId } = event
  // What has no time comes first in its day.
  return { dayMs, startMs: allDay ? 0 : startMs, item: { id, title, when, calendarId } }
}

/** Each event once, on the first day that still sees it. */
export function agendaDays(events: readonly CalendarEvent[], now: number): readonly AgendaDay[] {
  const end = midnight(now, AGENDA_DAYS)
  const list = events
    .flatMap((event) => placed(event, now) ?? [])
    .filter(({ dayMs }) => dayMs < end)
    .toSorted((a, b) => a.dayMs - b.dayMs || a.startMs - b.startMs)
  return [...new Set(list.map(({ dayMs }) => dayMs))].map((dayMs) => ({
    dayMs,
    items: list.filter((one) => one.dayMs === dayMs).map(({ item }) => item),
  }))
}

/** Asked for, and the hub cannot read them now: nothing on them is not "no events". */
export const unreadOf = (
  calendars: readonly CalendarEntry[],
  chosen: readonly string[],
): readonly string[] =>
  calendars
    .filter(({ id, readBlocked }) => readBlocked && (chosen.length === 0 || chosen.includes(id)))
    .map(({ name }) => name)

/** Calendars were chosen and none of them is listed. */
export const areGone = (calendars: readonly CalendarEntry[], chosen: readonly string[]): boolean =>
  chosen.length > 0 && !calendars.some(({ id }) => chosen.includes(id))
