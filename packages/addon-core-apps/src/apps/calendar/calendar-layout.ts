/**
 * calendar-layout — where an event sits on a day, pure.
 *
 * The time contract of an event (hub `calendar-source`): a timed event is two instants; an all-day event
 * is a run of DATES stored as UTC midnights with an exclusive end. {@link eventLocalSpan} re-reads those
 * dates as local midnights — reading the instants in the local zone put an all-day event on the next day
 * for anyone ahead of UTC.
 */
import { addDays, startOfDay, wallClockMinutes } from './calendar-dates.js'
import type { CalendarEvent } from './calendar-types.js'

export interface LocalSpan {
  readonly startMs: number
  /** Exclusive. */
  readonly endMs: number
}

function localMidnightOfUtcDate(utcMs: number): number {
  const d = new Date(utcMs)
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime()
}

type EventTime = Pick<CalendarEvent, 'startMs' | 'endMs' | 'allDay'>

/** The interval an event occupies on the local clock. A degenerate all-day end is widened to one day. */
export function eventLocalSpan(ev: EventTime): LocalSpan {
  if (ev.allDay !== true) return { startMs: ev.startMs, endMs: ev.endMs }
  const startMs = localMidnightOfUtcDate(ev.startMs)
  const endMs = localMidnightOfUtcDate(ev.endMs)
  return endMs > startMs ? { startMs, endMs } : { startMs, endMs: addDays(startMs, 1) }
}

/** Does the event touch the local day starting at `dayMs`? A zero-length timed event touches the day it starts in. */
export function eventTouchesDay(ev: EventTime, dayMs: number): boolean {
  const nextDay = addDays(dayMs, 1)
  const span = eventLocalSpan(ev)
  if (span.endMs <= span.startMs) return span.startMs >= dayMs && span.startMs < nextDay
  return span.startMs < nextDay && span.endMs > dayMs
}

function byStartThenEnd(a: CalendarEvent, b: CalendarEvent): number {
  const sa = eventLocalSpan(a)
  const sb = eventLocalSpan(b)
  return sa.startMs - sb.startMs || sb.endMs - sa.endMs || a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
}

/** The events that touch `dayMs`: all-day first, then by start, longer first on a tie. */
export function eventsOnDay(events: readonly CalendarEvent[], dayMs: number): readonly CalendarEvent[] {
  return events
    .filter((ev) => eventTouchesDay(ev, dayMs))
    .sort((a, b) => Number(b.allDay === true) - Number(a.allDay === true) || byStartThenEnd(a, b))
}

export const MINUTES_PER_DAY = 24 * 60
/** The shortest block a timed event is drawn at, so a 5-minute event stays tappable. */
export const MIN_BLOCK_MINUTES = 30

export interface TimedPlacement {
  readonly event: CalendarEvent
  /** Minutes since the day's midnight, clipped to the day. */
  readonly startMin: number
  readonly endMin: number
  /** 0-based lane among the events it overlaps. */
  readonly column: number
  /** Lanes in its cluster of overlapping events. */
  readonly columns: number
}

export interface DayLayout {
  readonly allDay: readonly CalendarEvent[]
  readonly timed: readonly TimedPlacement[]
}

interface Block {
  readonly event: CalendarEvent
  readonly startMin: number
  readonly endMin: number
}

function blockOf(ev: CalendarEvent, dayMs: number): Block {
  const span = eventLocalSpan(ev)
  const nextDay = addDays(dayMs, 1)
  const startMin = span.startMs <= dayMs ? 0 : wallClockMinutes(span.startMs)
  const rawEnd = span.endMs >= nextDay ? MINUTES_PER_DAY : wallClockMinutes(span.endMs)
  // Drawn height: at least MIN_BLOCK_MINUTES, never past midnight (a late short event slides up instead).
  const endMin = Math.min(MINUTES_PER_DAY, Math.max(rawEnd, startMin + MIN_BLOCK_MINUTES))
  return { event: ev, startMin: Math.min(startMin, endMin - MIN_BLOCK_MINUTES), endMin }
}

/**
 * Splits a day into its all-day strip and its timed blocks. Timed blocks that overlap share the width:
 * each transitive cluster of overlapping events gets as many lanes as its busiest moment needs, and an
 * event takes the first lane free at its start.
 */
export function layoutDay(events: readonly CalendarEvent[], dayMs: number): DayLayout {
  const day = eventsOnDay(events, dayMs)
  const allDay = day.filter((ev) => ev.allDay === true)
  const blocks = day
    .filter((ev) => ev.allDay !== true)
    .map((ev) => blockOf(ev, dayMs))
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)

  const timed: TimedPlacement[] = []
  let cluster: Block[] = []
  let clusterEnd = -1
  const flush = (): void => {
    const laneEnds: number[] = []
    const lanes: number[] = []
    for (const block of cluster) {
      let lane = laneEnds.findIndex((end) => end <= block.startMin)
      if (lane === -1) lane = laneEnds.length
      laneEnds[lane] = block.endMin
      lanes.push(lane)
    }
    cluster.forEach((block, i) => {
      timed.push({ ...block, column: lanes[i] ?? 0, columns: laneEnds.length })
    })
    cluster = []
    clusterEnd = -1
  }
  for (const block of blocks) {
    if (cluster.length > 0 && block.startMin >= clusterEnd) flush()
    cluster.push(block)
    clusterEnd = Math.max(clusterEnd, block.endMin)
  }
  flush()
  return { allDay, timed }
}

export interface DaySummary {
  /** Distinct calendars with an event that day, first-seen order, at most `maxDots`. */
  readonly calendarIds: readonly string[]
  /** Calendars beyond `maxDots`. */
  readonly more: number
  readonly hasAllDay: boolean
  readonly count: number
}

/** What a month cell shows: a dot per calendar with an event, and whether an all-day bar is drawn. */
export function daySummary(events: readonly CalendarEvent[], dayMs: number, maxDots = 3): DaySummary {
  const day = eventsOnDay(events, dayMs)
  const ids: string[] = []
  for (const ev of day) if (!ids.includes(ev.calendarId)) ids.push(ev.calendarId)
  return {
    calendarIds: ids.slice(0, maxDots),
    more: Math.max(0, ids.length - maxDots),
    hasAllDay: day.some((ev) => ev.allDay === true),
    count: day.length,
  }
}

export interface AgendaGroup {
  readonly dayMs: number
  readonly events: readonly CalendarEvent[]
}

/** The days from `fromDayMs` (inclusive) to `toDayMs` (exclusive) that have events, in order; a multi-day event is on each. */
export function agendaGroups(events: readonly CalendarEvent[], fromDayMs: number, toDayMs: number): readonly AgendaGroup[] {
  const groups: AgendaGroup[] = []
  for (let day = startOfDay(fromDayMs); day < toDayMs; day = addDays(day, 1)) {
    const dayEvents = eventsOnDay(events, day)
    if (dayEvents.length > 0) groups.push({ dayMs: day, events: dayEvents })
  }
  return groups
}

/** The last local day an event touches (inclusive): an all-day event ends the day before its exclusive end. */
export function lastDayOf(ev: EventTime): number {
  const span = eventLocalSpan(ev)
  return startOfDay(span.endMs > span.startMs ? span.endMs - 1 : span.startMs)
}
