import {
  CALENDARS_READ_MAX_RANGE_DAYS,
  CALENDARS_READ_RANGE_ERROR_CODE,
  type CalendarEntry,
  type CalendarEvent,
  type CalendarInfo,
  type CalendarListEventsInput,
  type IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { CalendarSourceEntry } from '../calendars-checked-read.js'
import { CalendarRangeError, createCalendarsReadProvider } from '../calendars-read-provider.js'

const DAY = 86_400_000
const START = Date.UTC(2026, 11, 1)
/** What a question about the home has in all. */
const HOME_QUESTION_MS = 10_000

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

const EVENT: CalendarEvent = {
  id: 'src:e1',
  calendarId: 'src:c1',
  title: 'Dentist',
  startMs: START,
  endMs: START + DAY,
}
const ENTRY: CalendarEntry = {
  id: 'src:c1',
  name: 'Family',
  source: 'ha',
  enabled: true,
  writes: ['create', 'update', 'delete'],
  defaultColor: '#112233',
  color: '#112233',
  visible: true,
}

const listed = (name: string): CalendarInfo => ({
  id: name.toLowerCase(),
  name,
  source: 'ha',
  enabled: true,
  writes: [],
})
const readable = { ...EVENT, id: 'e1', calendarId: 'family' }
/** One that answers for one calendar of two, and one that does not even list its calendars. */
const SOURCES: readonly CalendarSourceEntry[] = [
  {
    id: 'one',
    provider: {
      listCalendars: async () => [listed('Family'), listed('Work')],
      listEvents: async () => [],
      listEventsChecked: async ({ calendarIds }) =>
        calendarIds?.includes('work') === true
          ? { events: [], unread: [{ calendarId: 'work', reason: 'sign-in-required' }] }
          : { events: [readable], unread: [] },
    },
  },
  {
    id: 'two',
    provider: {
      listCalendars: () => new Promise(() => undefined),
      listEvents: async () => [],
    },
  },
]

function setup() {
  const seen: CalendarListEventsInput[] = []
  const provider = createCalendarsReadProvider(
    {
      listCalendars: async () => [ENTRY],
      listEvents: async (input) => {
        seen.push(input)
        return [EVENT]
      },
    },
    logger(),
    { sources: () => SOURCES, timeoutMs: 20, logger: logger() },
  )
  return { provider, seen }
}

describe('calendars-read provider', () => {
  it('says which calendars could not be read beside the events of the others', async () => {
    const answer = await setup().provider.listEventsChecked({ startMs: START, endMs: START + DAY })
    expect(answer.events.map((event) => event.id)).toEqual(['one:e1'])
    expect(answer.unread).toEqual([
      { name: 'Work', reason: 'sign-in-required' },
      { name: null, reason: 'unreachable' },
    ])
  })

  it('answers in the time a person waits, however many calendars there are, and names the rest', async () => {
    vi.useFakeTimers()
    try {
      const names = Array.from({ length: 60 }, (_, at) => `Calendar ${at}`)
      let asked = 0
      const slow: CalendarSourceEntry = {
        id: 'slow',
        provider: {
          listCalendars: () =>
            new Promise((resolve) => setTimeout(() => resolve(names.map(listed)), 2_900)),
          listEvents: async () => [],
          listEventsChecked: () => {
            asked += 1
            return new Promise((resolve) =>
              setTimeout(() => resolve({ events: [], unread: [] }), 1_900),
            )
          },
        },
      }
      const silentOne: CalendarSourceEntry = {
        id: 'silent',
        provider: {
          listCalendars: async () => [listed('Silent')],
          listEvents: async () => [],
          listEventsChecked: () => new Promise(() => undefined),
        },
      }
      const mute: CalendarSourceEntry = {
        id: 'mute',
        provider: { listCalendars: () => new Promise(() => undefined), listEvents: async () => [] },
      }
      const provider = createCalendarsReadProvider(
        { listCalendars: async () => [], listEvents: async () => [] },
        logger(),
        { sources: () => [slow, silentOne, mute], timeoutMs: 8_000, logger: logger() },
      )
      const from = performance.now()
      const answering = provider
        .listEventsChecked({ startMs: START, endMs: START + DAY })
        .then((answer) => ({ answer, tookMs: performance.now() - from }))
      await vi.advanceTimersByTimeAsync(120_000)
      const { answer, tookMs } = await answering
      expect(tookMs).toBeLessThan(HOME_QUESTION_MS)
      expect(asked).toBeGreaterThan(0)
      expect(asked).toBeLessThan(names.length)
      expect(answer.unread).toHaveLength(names.length - asked + 2)
      expect(answer.unread).toContainEqual({ name: 'Calendar 59', reason: 'unreachable' })
      expect(answer.unread).toContainEqual({ name: 'Silent', reason: 'unreachable' })
      expect(answer.unread).toContainEqual({ name: null, reason: 'unreachable' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses the same windows on the checked read', async () => {
    await expect(
      setup().provider.listEventsChecked({ startMs: START, endMs: START - 1 }),
    ).rejects.toThrow(CalendarRangeError)
  })

  it('lists the aggregator calendars and answers a window at the limit', async () => {
    const { provider, seen } = setup()
    expect(await provider.listCalendars()).toEqual([ENTRY])
    const input = { startMs: START, endMs: START + CALENDARS_READ_MAX_RANGE_DAYS * DAY }
    expect(await provider.listEvents(input)).toEqual([EVENT])
    expect(seen).toEqual([input])
  })

  it('refuses a window past 62 days with a typed error naming the limit, and never reaches the aggregator', async () => {
    const { provider, seen } = setup()
    const wide = { startMs: START, endMs: START + CALENDARS_READ_MAX_RANGE_DAYS * DAY + 1 }
    const error: unknown = await provider.listEvents(wide).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CalendarRangeError)
    if (error instanceof CalendarRangeError) {
      expect(error.code).toBe(CALENDARS_READ_RANGE_ERROR_CODE)
      expect(error.message).toContain('62 days')
    }
    expect(seen).toEqual([])
  })

  it('refuses a reversed window', async () => {
    const { provider, seen } = setup()
    await expect(provider.listEvents({ startMs: START, endMs: START - 1 })).rejects.toBeInstanceOf(
      CalendarRangeError,
    )
    expect(seen).toEqual([])
  })

  it('refuses a window that is not finite or starts before the epoch', async () => {
    const { provider, seen } = setup()
    for (const window of [
      { startMs: Number.NaN, endMs: START },
      { startMs: START, endMs: Number.NaN },
      { startMs: START, endMs: Number.POSITIVE_INFINITY },
      { startMs: Number.NEGATIVE_INFINITY, endMs: START },
      { startMs: -DAY, endMs: START },
    ]) {
      await expect(provider.listEvents(window)).rejects.toBeInstanceOf(CalendarRangeError)
    }
    expect(seen).toEqual([])
  })
})
