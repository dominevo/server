/**
 * The words of one digest: today and tomorrow first, then the other days of the horizon. Days and
 * hours are the hub's own, as they were when the notification centre sent these digests.
 */
import { calendarEventLocalSpan, type CalendarEvent, type Locale } from '@dominevo/types'
import { calendarCountText, calendarText } from '../calendar-texts.js'

const DAY_DELIMITER = '────────'
const MAX_EVENT_LINES = 40
/** The send door's limit on a body. */
export const DIGEST_BODY_MAX = 4000

function dayKey(atMs: number): string {
  const d = new Date(atMs)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${String(d.getFullYear())}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

function startOfDay(atMs: number): number {
  const d = new Date(atMs)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function nextDay(atMs: number): number {
  const d = new Date(atMs)
  d.setDate(d.getDate() + 1)
  return d.getTime()
}

function clock(locale: Locale, atMs: number): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(atMs)
}

function eventLine(locale: Locale, event: CalendarEvent): string {
  const where =
    event.location !== undefined && event.location.length > 0
      ? calendarText(locale, 'digest.where', { location: event.location })
      : ''
  if (event.allDay === true) {
    return calendarText(locale, 'digest.lineAllDay', { title: event.title, where })
  }
  return calendarText(locale, 'digest.lineTimed', {
    when: `${clock(locale, event.startMs)}–${clock(locale, event.endMs)}`,
    title: event.title,
    where,
  })
}

interface DayOfEvents {
  readonly key: string
  readonly startMs: number
  readonly events: readonly CalendarEvent[]
}

function byDay(events: readonly CalendarEvent[]): readonly DayOfEvents[] {
  const days = new Map<string, DayOfEvents>()
  for (const event of events) {
    const firstMs = calendarEventLocalSpan(event).startMs
    const key = dayKey(firstMs)
    const day = days.get(key) ?? { key, startMs: startOfDay(firstMs), events: [] }
    days.set(key, { ...day, events: [...day.events, event] })
  }
  return [...days.values()].toSorted((a, b) => a.startMs - b.startMs)
}

function dayHeading(locale: Locale, day: DayOfEvents, today: string, tomorrow: string): string {
  const date = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(day.startMs)
  if (day.key === today) return calendarText(locale, 'digest.today', { date })
  if (day.key === tomorrow) return calendarText(locale, 'digest.tomorrow', { date })
  return date
}

/** The body, uncut. `events` are in the order they start. */
export function digestBody(
  locale: Locale,
  events: readonly CalendarEvent[],
  nowMs: number,
  horizonDays: number,
): string {
  if (events.length === 0) return calendarText(locale, 'digest.empty', { horizonDays })
  const today = dayKey(nowMs)
  const tomorrow = dayKey(nextDay(startOfDay(nowMs)))
  const days = byDay(events)
  const lead = days.filter((day) => day.key === today || day.key === tomorrow)
  const later = days.filter((day) => day.key !== today && day.key !== tomorrow)
  const lines: string[] = []
  let left = MAX_EVENT_LINES
  const push = (day: DayOfEvents): void => {
    if (left === 0) return
    const shown = day.events.slice(0, left)
    lines.push(dayHeading(locale, day, today, tomorrow))
    lines.push(...shown.map((event) => eventLine(locale, event)))
    left -= shown.length
  }
  for (const day of lead) push(day)
  if (lead.length > 0 && later.length > 0) lines.push(DAY_DELIMITER)
  for (const day of later) push(day)
  if (events.length > MAX_EVENT_LINES) {
    lines.push(calendarText(locale, 'digest.more', { count: events.length - MAX_EVENT_LINES }))
  }
  const [first = '', ...rest] = lines
  return [`${first.slice(0, 1).toLocaleUpperCase()}${first.slice(1)}`, ...rest].join('\n')
}

/** Cut at a line end, so the last line shown is a whole one. */
export function cutAtLine(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 2)
  const lineEnd = cut.lastIndexOf('\n')
  return `${lineEnd > 0 ? cut.slice(0, lineEnd) : cut}\n…`
}

export interface DigestWords {
  readonly title: string
  readonly body: string
}

export function digestWords(
  locale: Locale,
  events: readonly CalendarEvent[],
  nowMs: number,
  horizonDays: number,
): DigestWords {
  return {
    title: calendarCountText(locale, 'digest.title', events.length),
    body: cutAtLine(digestBody(locale, events, nowMs, horizonDays), DIGEST_BODY_MAX),
  }
}
