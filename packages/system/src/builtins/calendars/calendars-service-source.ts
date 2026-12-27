/**
 * The provider of the calendars service. It asks the calendar sources through the same checked read
 * as the reminders and the digest, and keeps no event: a calendar that was not read is "not known",
 * never "nothing planned".
 */
import {
  calendarEventLocalSpan,
  type CalendarEvent,
  type IServiceSourceProvider,
  type ServiceFreshness,
  type ServiceReason,
  type ServiceRow,
  type ServiceScalar,
  serviceSource,
} from '@dominevo/types'
import {
  type CalendarsCheckedReadDeps,
  type ListedCalendar,
  readCalendarsChecked,
} from './calendars-checked-read.js'
import { CALENDAR_DAY_SPANS, calendarsService } from './calendars-service.js'

const MINUTE_MS = 60_000
/** How far ahead the next event is looked for. */
const NEXT_WITHIN_DAYS = 30
/** Nothing says that a source changed, so an answer is worth this long, or to the next start or end. */
const FRESH_MS = 5 * MINUTE_MS
/** The time to an event that is near is asked for more often. */
const NEAR_MS = 60 * MINUTE_MS
const NEAR_FRESH_MS = MINUTE_MS
/** The door waits 5 seconds for everything it asks, the calendars listed before this included. */
const READ_LIMITS = { startWithinMs: 1_000, eachMs: 2_000 } as const

export interface CalendarsServiceDeps {
  readonly read: CalendarsCheckedReadDeps
  /** Every calendar the sources list; throws while one of them is not known. */
  readonly calendars: () => Promise<readonly ListedCalendar[]>
  readonly now: () => number
}

interface DayWindow {
  readonly startMs: number
  readonly endMs: number
}

/** The events of a window, by their time on the clock of the house. */
interface Agenda {
  readonly events: readonly AgendaEvent[]
  /** `false`: a calendar was not read, so an event that is not here is not known. */
  readonly complete: boolean
  readonly names: ReadonlyMap<string, string>
}

interface AgendaEvent extends DayWindow {
  readonly event: CalendarEvent
}

interface Answer {
  readonly value: ServiceScalar | null
  readonly reason?: ServiceReason
  readonly freshForMs?: number
}

const NOT_READ: Answer = { value: null, reason: 'read-failed' }
const NONE_AHEAD: Answer = { value: null, reason: 'no-value' }

function daysFrom(nowMs: number, from: number, days: number): DayWindow {
  const now = new Date(nowMs)
  const midnight = (offset: number): number =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime()
  return { startMs: midnight(from), endMs: midnight(from + days) }
}

function windowOf(nowMs: number, when: ServiceScalar | undefined): DayWindow | null {
  const span = Object.entries(CALENDAR_DAY_SPANS).find(([name]) => name === when)?.[1]
  return span === undefined ? null : daysFrom(nowMs, span.from, span.days)
}

/** The next moment an answer of this agenda may differ by itself. */
function freshUntil(agenda: Agenda, nowMs: number, freshForMs: number): number {
  const edges = agenda.events
    .flatMap(({ startMs, endMs }) => [startMs, endMs])
    .filter((edge) => edge > nowMs)
  return Math.min(nowMs + freshForMs, daysFrom(nowMs, 1, 1).startMs, ...edges)
}

export function createCalendarsServiceSource(deps: CalendarsServiceDeps): IServiceSourceProvider {
  /** The reads under way: the values of one batch share the read of their window. */
  const reading = new Map<string, Promise<Agenda>>()

  const readAgenda = async (item: string | null, window: DayWindow): Promise<Agenda> => {
    const listed = await deps.calendars()
    const asked = listed.filter((calendar) => item === null || calendar.id === item)
    const { events, unread } = await readCalendarsChecked(
      { ...deps.read, timeoutMs: Math.min(deps.read.timeoutMs, READ_LIMITS.eachMs) },
      {
        // An all-day event is a date in UTC, up to a day away from the same date here.
        startMs: window.startMs - 24 * 60 * MINUTE_MS,
        endMs: window.endMs + 24 * 60 * MINUTE_MS,
        calendarIds: asked.map(({ id }) => id),
        startWithinMs: READ_LIMITS.startWithinMs,
      },
    )
    return {
      events: events
        .map((event) => ({ event, ...calendarEventLocalSpan(event) }))
        .filter(({ startMs, endMs }) => startMs < window.endMs && endMs > window.startMs)
        .toSorted((a, b) => a.startMs - b.startMs),
      complete: (item === null || asked.length > 0) && unread.length === 0,
      names: new Map(listed.map(({ id, name }) => [id, name])),
    }
  }

  const agendaOf = (item: string | null, window: DayWindow): Promise<Agenda> => {
    const key = JSON.stringify([item, window.startMs, window.endMs])
    const joined = reading.get(key)
    if (joined !== undefined) return joined
    const started = readAgenda(item, window).finally(() => reading.delete(key))
    reading.set(key, started)
    return started
  }

  const nextAnswer = (value: string, { events, complete }: Agenda, nowMs: number): Answer => {
    if (!complete) return NOT_READ
    const next = events.find(({ startMs }) => startMs > nowMs)
    if (next === undefined) return NONE_AHEAD
    if (value === 'next.title') return { value: next.event.title }
    const aheadMs = next.startMs - nowMs
    return {
      value: Math.round(aheadMs / 1_000),
      ...(aheadMs <= NEAR_MS ? { freshForMs: NEAR_FRESH_MS } : {}),
    }
  }

  const answered = (
    agenda: Agenda,
    nowMs: number,
    { value, reason, freshForMs = FRESH_MS }: Answer,
  ): ServiceFreshness & Omit<Answer, 'freshForMs'> => ({
    value,
    ...(reason === undefined ? {} : { reason }),
    asOfMs: nowMs,
    freshUntilMs: freshUntil(agenda, nowMs, freshForMs),
  })

  return serviceSource(calendarsService, {
    now: deps.now,
    items: async () => ({
      items: (await deps.calendars()).map(({ id, name }) => ({ id, name, ownerUserId: null })),
      removed: [],
    }),
    read: async ({ item, value, args }) => {
      const nowMs = deps.now()
      const notOurs = {
        value: null,
        reason: 'no-binding',
        asOfMs: null,
        freshUntilMs: null,
      } as const
      switch (value) {
        case 'event.now': {
          const agenda = await agendaOf(item, daysFrom(nowMs, 0, 1))
          const running = agenda.events.some((e) => e.startMs <= nowMs && e.endMs > nowMs)
          // One event that runs is enough; that none does is known only when all were read.
          const known = running || agenda.complete
          return answered(agenda, nowMs, known ? { value: running } : NOT_READ)
        }
        case 'next.title':
        case 'next.startsIn': {
          const agenda = await agendaOf(item, daysFrom(nowMs, 0, NEXT_WITHIN_DAYS))
          return answered(agenda, nowMs, nextAnswer(value, agenda, nowMs))
        }
        case 'day.count': {
          const window = windowOf(nowMs, args.when)
          if (window === null) return notOurs
          const agenda = await agendaOf(item, window)
          const count: Answer = agenda.complete ? { value: agenda.events.length } : NOT_READ
          return answered(agenda, nowMs, count)
        }
        default:
          return notOurs
      }
    },
    list: async ({ item, list, args, limit }) => {
      const nowMs = deps.now()
      const window = list === 'events' ? windowOf(nowMs, args.when) : null
      if (window === null) {
        return { rows: null, reason: 'no-binding', asOfMs: null, freshUntilMs: null }
      }
      const agenda = await agendaOf(item, window)
      const age = { asOfMs: nowMs, freshUntilMs: freshUntil(agenda, nowMs, FRESH_MS) }
      if (!agenda.complete) return { rows: null, reason: 'read-failed', ...age }
      const rows = agenda.events.slice(0, limit).map(
        ({ event, startMs, endMs }): ServiceRow => ({
          id: event.id,
          title: event.title,
          startMs,
          endMs,
          allDay: event.allDay === true,
          location: event.location ?? null,
          calendar: agenda.names.get(event.calendarId) ?? null,
        }),
      )
      return { rows, ...age }
    },
  })
}
