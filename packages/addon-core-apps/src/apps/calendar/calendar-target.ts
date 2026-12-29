/**
 * calendar-target — the landing targets the Calendar app parses (`day:YYYY-MM-DD`, `event:<eventId>`; planning#1440 —
 * `weather:<placeId>`; planning#1733).
 * The route receives the raw string as its `target` param; anything else is ignored by the screen, never an error.
 */
import type { CalendarEvent } from './calendar-types.js'

export type CalendarTarget =
  | { readonly kind: 'day'; readonly dayMs: number }
  | { readonly kind: 'event'; readonly eventId: string }
  | { readonly kind: 'weather'; readonly placeId: string }

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** The local midnight of `YYYY-MM-DD`; `null` for a date that does not exist (2026-02-30 is not March 2). */
export function parseDayTarget(value: string): number | null {
  const match = DAY.exec(value)
  if (match === null) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date.getTime() : null
}

export function parseCalendarTarget(raw: string | undefined): CalendarTarget | null {
  if (raw === undefined) return null
  const colon = raw.indexOf(':')
  if (colon === -1) return null
  const kind = raw.slice(0, colon)
  const value = raw.slice(colon + 1)
  if (kind === 'day') {
    const dayMs = parseDayTarget(value)
    return dayMs === null ? null : { kind: 'day', dayMs }
  }
  if (kind === 'event' && value !== '') return { kind: 'event', eventId: value }
  if (kind === 'weather' && value !== '') return { kind: 'weather', placeId: value }
  return null
}

/** The event a target names among the events the screen has loaded; `undefined` when it is not in that window. */
export function findTargetEvent(events: readonly CalendarEvent[], eventId: string): CalendarEvent | undefined {
  return events.find((event) => event.id === eventId)
}
