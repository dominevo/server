import {
  CALENDARS_READ_MAX_RANGE_DAYS,
  CALENDARS_READ_RANGE_ERROR_CODE,
  type CalendarEntry,
  type CalendarEvent,
  type CalendarListEventsInput,
  type IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CalendarRangeError, createCalendarsReadProvider } from '../calendars-read-provider.js'

const DAY = 86_400_000
const START = Date.UTC(2026, 11, 1)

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
  )
  return { provider, seen }
}

describe('calendars-read provider', () => {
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
