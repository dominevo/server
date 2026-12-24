/**
 * WHAT should fire (planning#1452), as a pure function of the events read and every person's rule.
 *
 * For each person who follows the event's calendar: the event's own reminders when it has any
 * (`[]` = nobody), else that person's default for the calendar. An all-day event has exactly one
 * reminder, at the person's own time, unless the event switched it off. One reminder per person,
 * occurrence and offset; its key carries the person.
 */
import { createHash } from 'node:crypto'
import {
  occurrenceOn,
  zoneOnlySite,
  type CalendarEvent,
  type MyCalendarNotifications,
} from '@dominevo/types'
import type { StoredCalendarRule } from './calendar-notify-store.js'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

/** A reminder is still sent this long after its due time (a restart, a slow pass); later it is dropped. */
export const REMINDER_LATE_MS: number = 15 * MINUTE_MS

export interface WantedReminder {
  readonly key: string
  readonly userId: string
  readonly calendarId: string
  readonly eventId: string
  readonly eventKey: string
  readonly occurrenceStartMs: number
  readonly minutesBefore?: number
  readonly dueMs: number
  readonly title: string
  readonly startMs: number
  readonly endMs: number
  readonly allDay: boolean
  readonly location?: string
}

/** The series id of a recurring event, else its own id: what an occurrence is an occurrence OF. */
export function eventKeyOf(event: Pick<CalendarEvent, 'id' | 'seriesId'>): string {
  return event.seriesId ?? event.id
}

/**
 * The key of one reminder. The all-day one carries no time: moving a person's all-day time after
 * they were notified must not notify them again.
 */
export function reminderKey(
  userId: string,
  calendarId: string,
  eventKey: string,
  occurrenceStartMs: number,
  minutesBefore: number | undefined,
): string {
  const digest = createHash('sha256')
    .update([userId, calendarId, eventKey, String(occurrenceStartMs)].join('\u0000'))
    .digest('hex')
    .slice(0, 40)
  return `rem:v1:${digest}:${minutesBefore === undefined ? 'ad' : `m${String(minutesBefore)}`}`
}

/** When the all-day reminder of an event is due: the person's time, on the hub's wall clock. */
export function allDayDueMs(
  firstDayStartMs: number,
  allDayTime: MyCalendarNotifications['allDayTime'],
  timeZone: string,
): number | null {
  // An all-day event starts at the UTC midnight of its first date.
  const localDate = new Date(firstDayStartMs - allDayTime.daysBefore * DAY_MS)
    .toISOString()
    .slice(0, 10)
  return occurrenceOn(
    {
      kind: 'clock',
      hh: Math.floor(allDayTime.minuteOfDay / 60),
      mm: allDayTime.minuteOfDay % 60,
    },
    localDate,
    zoneOnlySite(timeZone),
  )
}

function frozen(
  event: CalendarEvent,
): Pick<WantedReminder, 'title' | 'startMs' | 'endMs' | 'allDay' | 'location'> {
  return {
    title: event.title,
    startMs: event.startMs,
    endMs: event.endMs,
    allDay: event.allDay === true,
    ...(event.location !== undefined ? { location: event.location } : {}),
  }
}

function remindersOfOne(
  event: CalendarEvent,
  rule: StoredCalendarRule,
  timeZone: string,
): readonly WantedReminder[] {
  const { settings, userId } = rule
  const followed = settings.followed[event.calendarId]
  if (!settings.remindersEnabled || followed === undefined || !followed.enabled) return []
  const eventKey = eventKeyOf(event)
  const base = {
    userId,
    calendarId: event.calendarId,
    eventId: event.id,
    eventKey,
    occurrenceStartMs: event.startMs,
    ...frozen(event),
  }
  if (event.allDay === true) {
    if (event.allDayReminder === false) return []
    const dueMs = allDayDueMs(event.startMs, settings.allDayTime, timeZone)
    if (dueMs === null) return []
    return [
      {
        ...base,
        key: reminderKey(userId, event.calendarId, eventKey, event.startMs, undefined),
        dueMs,
      },
    ]
  }
  const minutes = new Set((event.reminders ?? followed.reminders).map((r) => r.minutesBefore))
  return [...minutes].map((minutesBefore) => ({
    ...base,
    key: reminderKey(userId, event.calendarId, eventKey, event.startMs, minutesBefore),
    minutesBefore,
    dueMs: event.startMs - minutesBefore * MINUTE_MS,
  }))
}

export function wantedReminders(
  events: readonly CalendarEvent[],
  rules: readonly StoredCalendarRule[],
  timeZone: string,
): readonly WantedReminder[] {
  const out = new Map<string, WantedReminder>()
  for (const rule of rules) {
    for (const event of events) {
      for (const wanted of remindersOfOne(event, rule, timeZone)) out.set(wanted.key, wanted)
    }
  }
  return [...out.values()]
}

/** Muted at that moment: forever (`untilMs: null`) or until a moment it has not reached. */
export function isMuted(settings: MyCalendarNotifications, atMs: number): boolean {
  return settings.mute !== null && (settings.mute.untilMs === null || atMs < settings.mute.untilMs)
}
