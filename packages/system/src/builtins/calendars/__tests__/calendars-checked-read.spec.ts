import type {
  CalendarEvent,
  CalendarListEventsCheckedResult,
  ICalendarSourceProvider,
  IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  CALENDAR_LISTING_FRESH_MS,
  CALENDAR_READ_CONCURRENCY,
  CalendarListingMemo,
  listCalendarsChecked,
  readCalendarsChecked,
  type CalendarSourceEntry,
} from '../calendars-checked-read.js'

function quietLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const WINDOW = { startMs: 1_000, endMs: 9_000 }

function event(calendarId: string, id: string): CalendarEvent {
  return { id, calendarId, title: 'Dentist', startMs: 2_000, endMs: 3_000 }
}

function checkedSource(answer: CalendarListEventsCheckedResult): ICalendarSourceProvider {
  return {
    listCalendars: async () => [],
    listEvents: async () => answer.events,
    listEventsChecked: async () => answer,
  }
}

function read(
  sources: readonly CalendarSourceEntry[],
  calendarIds: readonly string[],
  timeoutMs = 1_000,
): Promise<CalendarListEventsCheckedResult> {
  return readCalendarsChecked(
    { sources: () => sources, timeoutMs, logger: quietLogger() },
    { ...WINDOW, calendarIds },
  )
}

describe('the checked read of the calendar sources', () => {
  it('a complete read names nothing unread and stamps the ids', async () => {
    const out = await read(
      [{ id: 'src', provider: checkedSource({ events: [event('work', 'e1')], unread: [] }) }],
      ['src:work'],
    )
    expect(out.unread).toEqual([])
    expect(out.events.map((e) => [e.calendarId, e.id])).toEqual([['src:work', 'src:e1']])
  })

  it('a source that throws leaves every one of its calendars unread, the others are read', async () => {
    const failing: ICalendarSourceProvider = {
      listCalendars: async () => [],
      listEvents: async () => [],
      listEventsChecked: async () => {
        throw new Error('boom')
      },
    }
    const out = await read(
      [
        { id: 'bad', provider: failing },
        { id: 'good', provider: checkedSource({ events: [event('home', 'e2')], unread: [] }) },
      ],
      ['bad:a', 'bad:b', 'good:home'],
    )
    expect(out.unread).toEqual([
      { calendarId: 'bad:a', reason: 'unreachable' },
      { calendarId: 'bad:b', reason: 'unreachable' },
    ])
    expect(out.events.map((e) => e.id)).toEqual(['good:e2'])
  })

  it('a source that never answers is unread after the timeout', async () => {
    const hanging: ICalendarSourceProvider = {
      listCalendars: async () => [],
      listEvents: async () => [],
      listEventsChecked: () => new Promise<CalendarListEventsCheckedResult>(() => {}),
    }
    const out = await read([{ id: 'slow', provider: hanging }], ['slow:a'], 20)
    expect(out.unread).toEqual([{ calendarId: 'slow:a', reason: 'unreachable' }])
  })

  it('a source without a checked read gives its events, and all its calendars are unread', async () => {
    const plain: ICalendarSourceProvider = {
      listCalendars: async () => [],
      listEvents: async () => [event('a', 'e3')],
    }
    const out = await read([{ id: 'old', provider: plain }], ['old:a'])
    expect(out.events.map((e) => e.id)).toEqual(['old:e3'])
    expect(out.unread).toEqual([{ calendarId: 'old:a', reason: 'unreachable' }])
  })

  it('what the source itself could not read is passed on under the aggregated id', async () => {
    const out = await read(
      [
        {
          id: 'src',
          provider: checkedSource({
            events: [],
            unread: [{ calendarId: 'work', reason: 'sign-in-required' }],
          }),
        },
      ],
      ['src:work'],
    )
    expect(out.unread).toEqual([{ calendarId: 'src:work', reason: 'sign-in-required' }])
  })

  it('a calendar no source owns is unread; the longest source id owns a shared prefix', async () => {
    const short = checkedSource({ events: [event('x', 'short')], unread: [] })
    const long = checkedSource({ events: [event('x', 'long')], unread: [] })
    const shortSpy = vi.spyOn(short, 'listEventsChecked')
    const out = await read(
      [
        { id: 'a', provider: short },
        { id: 'a:b', provider: long },
      ],
      ['a:b:x', 'nobody:cal'],
    )
    expect(shortSpy).not.toHaveBeenCalled()
    expect(out.events.map((e) => e.id)).toEqual(['a:b:long'])
    expect(out.unread).toEqual([{ calendarId: 'nobody:cal', reason: 'unreachable' }])
  })

  it('the listing names the sources that did not answer', async () => {
    const answering: ICalendarSourceProvider = {
      listCalendars: async () => [
        {
          id: 'work',
          name: 'Work',
          source: 'addon',
          enabled: true,
          writes: [],
          storesReminders: true,
        },
      ],
      listEvents: async () => [],
    }
    const failing: ICalendarSourceProvider = {
      listCalendars: async () => {
        throw new Error('down')
      },
      listEvents: async () => [],
    }
    const out = await listCalendarsChecked({
      sources: () => [
        { id: 'ok', provider: answering },
        { id: 'down', provider: failing },
      ],
      timeoutMs: 1_000,
      logger: quietLogger(),
    })
    expect(out.calendars).toEqual([
      { id: 'ok:work', name: 'Work', sourceId: 'ok', storesReminders: true },
    ])
    expect(out.unanswered).toEqual(['down'])
  })
})

describe('every calendar is read on its own (planning#1452 review)', () => {
  it('a calendar that never answers is unread alone: the others of its source are read', async () => {
    const provider: ICalendarSourceProvider = {
      listCalendars: async () => [],
      listEvents: async () => [],
      listEventsChecked: (input) =>
        input.calendarIds?.includes('slow') === true
          ? new Promise<CalendarListEventsCheckedResult>(() => {})
          : Promise.resolve({
              events: (input.calendarIds ?? []).map((id) => event(id, `e-${id}`)),
              unread: [],
            }),
    }
    const out = await read([{ id: 'src', provider }], ['src:a', 'src:slow', 'src:b'], 20)
    expect(out.unread).toEqual([{ calendarId: 'src:slow', reason: 'unreachable' }])
    expect(out.events.map((e) => e.id).toSorted()).toEqual(['src:e-a', 'src:e-b'])
  })

  it('a source is asked for a few calendars at a time, and every one of them is read', async () => {
    let running = 0
    let most = 0
    const provider: ICalendarSourceProvider = {
      listCalendars: async () => [],
      listEvents: async () => [],
      listEventsChecked: async (input) => {
        running += 1
        most = Math.max(most, running)
        await new Promise<void>((resolve) => setTimeout(resolve, 2))
        running -= 1
        return {
          events: (input.calendarIds ?? []).map((id) => event(id, `e-${id}`)),
          unread: [],
        }
      },
    }
    const ids = Array.from({ length: 11 }, (_, i) => `src:c${String(i)}`)
    const out = await read([{ id: 'src', provider }], ids)
    expect(out.unread).toEqual([])
    expect(out.events).toHaveLength(11)
    expect(most).toBe(CALENDAR_READ_CONCURRENCY)
  })
})

describe('what the sources listed lately', () => {
  function listingSource(calls: { n: number }): ICalendarSourceProvider {
    return {
      listCalendars: async () => {
        calls.n += 1
        return [{ id: 'work', name: 'Work', source: 'addon', enabled: true, writes: [] }]
      },
      listEvents: async () => [],
    }
  }

  it('only the sources asked for are asked', async () => {
    const a = { n: 0 }
    const b = { n: 0 }
    const out = await listCalendarsChecked(
      {
        sources: () => [
          { id: 'a', provider: listingSource(a) },
          { id: 'b', provider: listingSource(b) },
        ],
        timeoutMs: 1_000,
        logger: quietLogger(),
      },
      { sourceIds: ['b'] },
    )
    expect([a.n, b.n]).toEqual([0, 1])
    expect(out.calendars.map((c) => c.id)).toEqual(['b:work'])
  })

  it('an answer is remembered for a while, and a source that did not answer is not', async () => {
    let now = 1_000
    const listing = new CalendarListingMemo(() => now)
    const failing: ICalendarSourceProvider = {
      listCalendars: async () => {
        throw new Error('down')
      },
      listEvents: async () => [],
    }
    await listCalendarsChecked({
      sources: () => [
        { id: 'ok', provider: listingSource({ n: 0 }) },
        { id: 'down', provider: failing },
      ],
      timeoutMs: 1_000,
      logger: quietLogger(),
      listing,
    })
    expect(listing.recent('ok', CALENDAR_LISTING_FRESH_MS)?.map((c) => c.id)).toEqual(['ok:work'])
    expect(listing.recent('down', CALENDAR_LISTING_FRESH_MS)).toBeNull()
    now += CALENDAR_LISTING_FRESH_MS + 1
    expect(listing.recent('ok', CALENDAR_LISTING_FRESH_MS)).toBeNull()
  })

  it('a list in which a calendar cannot be read right now is answered and NOT remembered', async () => {
    const listing = new CalendarListingMemo(() => 1_000)
    const blocked: ICalendarSourceProvider = {
      listCalendars: async () => [
        {
          id: 'work',
          name: 'Work',
          source: 'addon',
          enabled: true,
          writes: [],
          readBlocked: { reason: 'unreachable' },
        },
      ],
      listEvents: async () => [],
    }
    const out = await listCalendarsChecked({
      sources: () => [{ id: 'off', provider: blocked }],
      timeoutMs: 1_000,
      logger: quietLogger(),
      listing,
    })
    expect(out.calendars.map((c) => c.id)).toEqual(['off:work'])
    expect(listing.recent('off', CALENDAR_LISTING_FRESH_MS)).toBeNull()
  })
})

describe('what a failed read says in the log', () => {
  it('the source own id of the calendar is not in the line', async () => {
    const logger = quietLogger()
    const failing: ICalendarSourceProvider = {
      listCalendars: async () => [],
      listEvents: async () => [],
      listEventsChecked: async () => {
        throw new Error('no such calendar: someone@example.com')
      },
    }
    await readCalendarsChecked(
      { sources: () => [{ id: 'bad', provider: failing }], timeoutMs: 1_000, logger },
      { startMs: 0, endMs: 1_000, calendarIds: ['bad:someone@example.com'] },
    )
    const lines = JSON.stringify(vi.mocked(logger.warn).mock.calls)
    expect(lines).toContain('checked read failed')
    expect(lines).toContain('no such calendar')
    expect(lines).not.toContain('example.com')
  })
})
