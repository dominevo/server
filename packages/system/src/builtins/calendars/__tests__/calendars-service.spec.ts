/** The calendars as a service, through the real door. */
import {
  SUPPORTED_LOCALES,
  type CalendarEvent,
  type ICalendarSourceProvider,
  type ServiceArgs,
  type ServiceValueRef,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createTestLogger } from '../../app-rules/__tests__/test-logger.js'
import { ADMIN_TOKEN as HOUSE } from '../../services/__tests__/door-world.js'
import { createServicesDoor } from '../../services/services-door.js'
import { calendarsService } from '../calendars-service.js'
import { createCalendarsServiceSource } from '../calendars-service-source.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** Ten in the morning on the clock of the machine. */
const NOW = new Date(2026, 5, 10, 10).getTime()

function eventOf(id: string, startMs: number, endMs: number, over = {}): CalendarEvent {
  return { id, calendarId: 'family', title: id, startMs, endMs, location: 'Here', ...over }
}

const RUNNING = eventOf('running', NOW - HOUR, NOW + HOUR)
const NEXT = eventOf('next', NOW + 2 * HOUR, NOW + 3 * HOUR)
const ALL_DAY_TOMORROW = eventOf('trip', Date.UTC(2026, 5, 11), Date.UTC(2026, 5, 12), {
  allDay: true,
})

interface World {
  events: readonly CalendarEvent[]
  unread: readonly string[]
  asked: number
  now: number
}

function open(over: Partial<World> = {}) {
  const world: World = {
    events: [RUNNING, NEXT, ALL_DAY_TOMORROW],
    unread: [],
    asked: 0,
    now: NOW,
    ...over,
  }
  const { logger } = createTestLogger()
  const provider: ICalendarSourceProvider = {
    listCalendars: async () => [],
    listEvents: async () => [],
    listEventsChecked: async ({ calendarIds = [] }) => {
      world.asked += 1
      return {
        events: world.events.filter((event) => calendarIds.includes(event.calendarId)),
        unread: world.unread
          .filter((id) => calendarIds.includes(id))
          .map((calendarId) => ({ calendarId, reason: 'unreachable' as const })),
      }
    },
  }
  const source = createCalendarsServiceSource({
    read: { sources: () => [{ id: 'src', provider }], timeoutMs: 1_000, logger },
    calendars: async () =>
      ['family', 'work'].map((id) => ({
        id: `src:${id}`,
        name: id,
        sourceId: 'src',
        storesReminders: false,
      })),
    now: () => world.now,
  })
  const door = createServicesDoor({
    logger,
    usage: [],
    accounts: async () => [],
    sources: () => ({
      running: [{ addonId: 'calendars', provider: source }],
      installed: Promise.resolve({ addonIds: ['calendars'], known: true }),
    }),
  })
  const read = async (value: string, args?: ServiceArgs, item?: string) => {
    const ref: ServiceValueRef = {
      service: 'calendars',
      value,
      ...(args === undefined ? {} : { args }),
      ...(item === undefined ? {} : { item }),
    }
    const [answer] = (await door.read({ caller: HOUSE, refs: [ref] })).answers
    if (answer === undefined) throw new Error('no answer')
    return answer
  }
  return { world, source, door, read }
}

const TODAY = { when: 'today' }

describe('the calendars service', () => {
  it('answers every value and every list it declares, and nothing else', async () => {
    const { door, source } = open()
    const [described] = (await door.describe({ caller: HOUSE })).services
    if (described === undefined) throw new Error('the calendars are not offered')
    for (const { id, args } of described.values) {
      const refs = [
        {
          service: 'calendars',
          item: 'src:family',
          value: id,
          ...(args.length > 0 ? { args: TODAY } : {}),
        },
      ]
      const { answers } = await door.read({ caller: HOUSE, refs })
      expect(answers[0]?.reason, id).toBeUndefined()
      expect(answers[0]?.value, id).not.toBeNull()
    }
    const ref = { service: 'calendars', item: 'src:family', list: 'events', args: TODAY }
    const { rows } = await door.readList({ caller: HOUSE, ref })
    expect(rows?.map((row) => row['id'])).toEqual(['src:running', 'src:next'])
    for (const column of described.lists[0]?.columns ?? []) {
      expect(rows?.[0]?.[column.id], column.id).not.toBeNull()
    }
    const undeclared = { item: null, value: 'next.location', args: {} }
    const { answers } = await source.read({
      service: 'calendars',
      forUserId: null,
      refs: [undeclared],
    })
    expect(answers[0]).toMatchObject({ value: null, reason: 'no-binding' })
  })

  it.each(SUPPORTED_LOCALES)('has its texts in "%s"', (locale) => {
    expect(() => calendarsService(locale)).not.toThrow()
  })

  it('reads one calendar, or all of them together', async () => {
    const { read } = open()
    expect((await read('event.now')).value).toBe(true)
    expect((await read('event.now', {}, 'src:work')).value).toBe(false)
    expect((await read('next.title')).value).toBe('next')
    expect((await read('next.startsIn')).value).toBe(2 * 60 * 60)
    expect((await read('next.title', {}, 'src:work')).reason).toBe('no-value')
    expect((await read('day.count', { when: 'tomorrow' })).value).toBe(1)
    expect((await read('day.count', { when: 'next-7-days' })).value).toBe(3)
  })

  it('a calendar that was not read is not an empty one', async () => {
    const { world, read, door } = open({ events: [], unread: ['work'] })
    for (const [value, args] of [
      ['event.now', {}],
      ['next.title', {}],
      ['day.count', TODAY],
    ] as const) {
      expect(await read(value, args), value).toMatchObject({ value: null, reason: 'read-failed' })
    }
    const ref = { service: 'calendars', list: 'events', args: TODAY }
    expect(await door.readList({ caller: HOUSE, ref })).toMatchObject({
      rows: null,
      reason: 'read-failed',
    })
    // An event that runs is known whatever the other calendar holds.
    world.events = [RUNNING]
    expect((await read('event.now')).value).toBe(true)
  })

  it('is worth asking again when the next event starts or ends, and sooner when one is near', async () => {
    const { world, read } = open({ events: [NEXT] })
    expect((await read('event.now')).freshUntilMs).toBe(NOW + 5 * MINUTE)
    world.now = NEXT.startMs - 2 * MINUTE
    expect((await read('event.now')).freshUntilMs).toBe(NEXT.startMs)
    expect((await read('next.startsIn')).freshUntilMs).toBe(world.now + MINUTE)
  })

  it('the values of one read share one question to the source, and nothing is kept after it', async () => {
    const { world, door, read } = open()
    const refs = ['next.title', 'next.startsIn'].map((value) => ({
      service: 'calendars',
      item: 'src:family',
      value,
    }))
    await door.read({ caller: HOUSE, refs })
    expect(world.asked).toBe(1)
    world.events = []
    expect((await read('next.title', {}, 'src:family')).reason).toBe('no-value')
  })
})
