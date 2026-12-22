/**
 * calendar-form-model — the create / edit form of an event as a draft, pure.
 *
 * Fields of the hub's event today: title, start / end, all-day, location, notes (`description`). The form
 * keeps an all-day span as local DATES (the end is the LAST day, inclusive) and converts to the hub's
 * UTC-midnight, exclusive-end contract only in {@link toDraft}. Reminders, repeat and link have no hub
 * field yet; they join this state when the hub grows them.
 */
import { addDays, startOfDay } from './calendar-dates.js'
import { eventLocalSpan, lastDayOf } from './calendar-layout.js'
import type { CalendarEntry, CalendarEvent, CalendarEventDraft } from './calendar-types.js'

export interface EventFormState {
  readonly title: string
  readonly calendarId: string | null
  readonly allDay: boolean
  /** Timed: an instant. All-day: a local midnight. */
  readonly startMs: number
  /** Timed: an instant (exclusive). All-day: the local midnight of the LAST day. */
  readonly endMs: number
  readonly location: string
  readonly notes: string
}

/** Whether the person has typed or changed anything since the form opened from `initial`. */
export function isFormDirty(initial: EventFormState, state: EventFormState): boolean {
  return (
    initial.title !== state.title ||
    initial.calendarId !== state.calendarId ||
    initial.allDay !== state.allDay ||
    initial.startMs !== state.startMs ||
    initial.endMs !== state.endMs ||
    initial.location !== state.location ||
    initial.notes !== state.notes
  )
}

export type FormProblem = 'title-required' | 'calendar-required' | 'ends-before-start'

const HOUR_MS = 3_600_000
const DEFAULT_START_HOUR = 9

/** The local instant at `hour`:00 on the day of `ms`. */
function atHour(ms: number, hour: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour).getTime()
}

/** A fresh event on `dayMs`: today's next full hour for an hour, else 09:00 on a later or earlier day. */
export function newEventState(dayMs: number, nowMs: number, calendarId: string | null): EventFormState {
  const day = startOfDay(dayMs)
  const now = new Date(nowMs)
  const sameDay = startOfDay(nowMs) === day
  const startHour = sameDay ? Math.min(now.getHours() + 1, 23) : DEFAULT_START_HOUR
  const start = atHour(day, startHour)
  return { title: '', calendarId, allDay: false, startMs: start, endMs: start + HOUR_MS, location: '', notes: '' }
}

export function stateFromEvent(ev: CalendarEvent): EventFormState {
  const base = { title: ev.title, calendarId: ev.calendarId, location: ev.location ?? '', notes: ev.description ?? '' }
  if (ev.allDay === true) {
    return { ...base, allDay: true, startMs: eventLocalSpan(ev).startMs, endMs: lastDayOf(ev) }
  }
  return { ...base, allDay: false, startMs: ev.startMs, endMs: ev.endMs }
}

function utcMidnightOfLocalDate(localMs: number): number {
  const d = new Date(localMs)
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
}

/** The hub's draft: all-day dates as UTC midnights with an exclusive end; empty optional text left out. */
export function toDraft(state: EventFormState): CalendarEventDraft {
  const location = state.location.trim()
  const notes = state.notes.trim()
  const times = state.allDay
    ? { startMs: utcMidnightOfLocalDate(state.startMs), endMs: utcMidnightOfLocalDate(addDays(state.endMs, 1)), allDay: true }
    : { startMs: state.startMs, endMs: state.endMs, allDay: false }
  return { title: state.title.trim(), ...times, ...(location !== '' ? { location } : {}), ...(notes !== '' ? { description: notes } : {}) }
}

export function problemsOf(state: EventFormState): readonly FormProblem[] {
  const out: FormProblem[] = []
  if (state.title.trim() === '') out.push('title-required')
  if (state.calendarId === null) out.push('calendar-required')
  if (state.allDay ? state.endMs < state.startMs : state.endMs <= state.startMs) out.push('ends-before-start')
  return out
}

/** Switching all-day on snaps to dates; off gives the first day a 09:00 hour. */
export function withAllDay(state: EventFormState, allDay: boolean): EventFormState {
  if (allDay === state.allDay) return state
  if (allDay) return { ...state, allDay, startMs: startOfDay(state.startMs), endMs: startOfDay(Math.max(state.startMs, state.endMs - 1)) }
  const start = atHour(state.startMs, DEFAULT_START_HOUR)
  return { ...state, allDay, startMs: start, endMs: start + HOUR_MS }
}

/** A new start keeps the event's length: the end moves with it. */
export function withStart(state: EventFormState, startMs: number): EventFormState {
  if (state.allDay) {
    const length = state.endMs - state.startMs
    const start = startOfDay(startMs)
    const days = Math.round(length / 86_400_000)
    return { ...state, startMs: start, endMs: addDays(start, Math.max(0, days)) }
  }
  return { ...state, startMs, endMs: startMs + (state.endMs - state.startMs) }
}

export function withEnd(state: EventFormState, endMs: number): EventFormState {
  return { ...state, endMs: state.allDay ? startOfDay(endMs) : endMs }
}

/** The calendars an event can be put in: enabled, not hidden-by-the-hub, and listing `create`. */
export function writableCalendars(calendars: readonly CalendarEntry[]): readonly CalendarEntry[] {
  return calendars.filter((c) => c.enabled && c.visible && c.writes.includes('create'))
}

/** Whether the event can be edited / deleted: its calendar lists the operation. */
export function canWrite(calendar: CalendarEntry | undefined, op: 'update' | 'delete'): boolean {
  return calendar !== undefined && calendar.writes.includes(op)
}
