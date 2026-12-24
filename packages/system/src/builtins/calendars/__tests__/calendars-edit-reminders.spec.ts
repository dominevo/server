/**
 * The reminder choices of an event on the write path (planning#1452).
 *
 * Disarm: give every source the reminders (`forSource` ignoring `stores`) and the "cannot store"
 * rows fail; stop saving the choice after a create and the overlay rows fail.
 */
import {
  createRecordsAccess,
  type CalendarCreateEventInput,
  type CalendarEvent,
  type CalendarInfo,
  type CalendarUpdateEventInput,
  type ICalendarSourceProvider,
  type ICalendarsEditProvider,
  type IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import {
  CalendarReminderExceptions,
  overlayReminderChoices,
  type ReminderChoiceLook,
} from '../calendar-reminder-exceptions.js'
import { CALENDAR_LISTING_FRESH_MS, CalendarListingMemo } from '../calendars-checked-read.js'
import { withReminderChoices } from '../calendars-edit-reminders.js'
import { createCalendarsWriter } from '../calendars-write.js'
import { calendarsRecordKinds } from '../record-kinds.js'

function quietLogger(): IScopedLogger {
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

interface FakeSource {
  readonly provider: ICalendarSourceProvider
  readonly created: CalendarCreateEventInput[]
  readonly updated: CalendarUpdateEventInput[]
  readonly events: Map<string, CalendarEvent>
  /** How often the source was asked for its calendars. */
  listed: number
  /** The source answers a create with the master of a series. */
  asSeries: boolean
  /** The source lists its calendar as one it cannot read right now. */
  blocked: boolean
}

/** A source with one calendar `cal`; it mints `e1`, `e2`… and keeps what it is given. */
function source(storesReminders: boolean): FakeSource {
  const created: CalendarCreateEventInput[] = []
  const updated: CalendarUpdateEventInput[] = []
  const events = new Map<string, CalendarEvent>()
  const info: CalendarInfo = {
    id: 'cal',
    name: 'Cal',
    source: 'addon',
    enabled: true,
    writes: ['create', 'update', 'delete'],
    ...(storesReminders ? { storesReminders: true } : {}),
  }
  const provider: ICalendarSourceProvider = {
    listCalendars: async () => {
      fake.listed += 1
      return [fake.blocked ? { ...info, readBlocked: { reason: 'unreachable' as const } } : info]
    },
    listEvents: async () => [...events.values()],
    createEvent: async (input) => {
      created.push(input)
      const { reminders, allDayReminder: _never, ...rest } = input.event
      const event: CalendarEvent = {
        ...rest,
        id: `e${created.length}`,
        calendarId: input.calendarId,
        ...(storesReminders && reminders !== undefined ? { reminders } : {}),
        ...(fake.asSeries ? { seriesId: `e${created.length}` } : {}),
      }
      events.set(event.id, event)
      return { ok: true, event }
    },
    updateEvent: async (input) => {
      updated.push(input)
      const before = events.get(input.eventId)
      if (before === undefined) return { ok: true }
      const event: CalendarEvent = {
        ...before,
        startMs: input.event.startMs ?? before.startMs,
        endMs: input.event.endMs ?? before.endMs,
      }
      events.set(input.eventId, event)
      return { ok: true, event }
    },
    deleteEvent: async (input) => {
      events.delete(input.eventId)
      return { ok: true }
    },
    getEvent: async (input) => {
      const event = events.get(input.eventId)
      return event === undefined
        ? { ok: false, reason: 'not-found' }
        : { ok: true, event, carries: [] }
    },
  }
  const fake: FakeSource = {
    provider,
    created,
    updated,
    events,
    listed: 0,
    blocked: false,
    asSeries: false,
  }
  return fake
}

interface World {
  readonly edit: ICalendarsEditProvider
  readonly exceptions: CalendarReminderExceptions
  readonly plain: FakeSource
  readonly storing: FakeSource
  readonly onWritten: ReturnType<typeof vi.fn>
  readonly logger: IScopedLogger
  readonly listing: CalendarListingMemo
  now: number
}

async function world(): Promise<World> {
  const recordsWorld = makeRecordsWorld()
  await recordsWorld.provider.init()
  const records = createRecordsAccess({
    owner: 'calendars',
    transport: recordsWorld.transportFor('calendars'),
    secrets: null,
  })
  await records.declare(calendarsRecordKinds)
  const exceptions = CalendarReminderExceptions.of(records)
  const plain = source(false)
  const storing = source(true)
  const sources = () => [
    { id: 'plain', provider: plain.provider },
    { id: 'storing', provider: storing.provider },
  ]
  const logger = quietLogger()
  const onWritten = vi.fn()
  const listing = new CalendarListingMemo(() => w.now)
  const edit = withReminderChoices(createCalendarsWriter({ sources, logger, timeoutMs: 1_000 }), {
    exceptions,
    listing,
    sources,
    timeoutMs: 1_000,
    logger,
    now: () => w.now,
    onWritten,
  })
  const w: World = { edit, exceptions, plain, storing, onWritten, logger, listing, now: 42 }
  return w
}

const TIMED = { title: 'Dentist', startMs: 1_000, endMs: 2_000 }
const ALL_DAY = { title: 'Bins', startMs: 0, endMs: 86_400_000, allDay: true }

describe('calendars-edit: the reminder choice of an event', () => {
  it('a calendar that cannot store reminders never sees them; the hub keeps them', async () => {
    const w = await world()
    const result = await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    expect(result).toMatchObject({ ok: true, event: { reminders: [{ minutesBefore: 10 }] } })
    expect(w.plain.created[0]?.event).toEqual(TIMED)
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toEqual({
      reminders: [{ minutesBefore: 10 }],
    })
    expect(w.onWritten).toHaveBeenCalledTimes(1)
  })

  it('a calendar that stores reminders is given them, and the hub keeps no copy', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'storing:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    expect(w.storing.created[0]?.event).toEqual({ ...TIMED, reminders: [{ minutesBefore: 10 }] })
    expect(await w.exceptions.get('storing:cal', 'storing:e1')).toBeNull()
  })

  it('"no reminder for this all-day event" is the hub\'s, even on a calendar that stores reminders', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'storing:cal',
      event: { ...ALL_DAY, allDayReminder: false },
    })
    expect(w.storing.created[0]?.event).toEqual(ALL_DAY)
    expect(await w.exceptions.get('storing:cal', 'storing:e1')).toEqual({ allDayReminder: false })
  })

  it('refuses minutes on an all-day event and the all-day switch on a timed one; nothing is written', async () => {
    const w = await world()
    const minutes = await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...ALL_DAY, reminders: [{ minutesBefore: 10 }] },
    })
    const flag = await w.edit.updateEvent({
      calendarId: 'plain:cal',
      eventId: 'plain:e1',
      event: { ...TIMED, allDayReminder: false },
    })
    expect(minutes).toMatchObject({ ok: false, reason: 'invalid' })
    expect(flag).toMatchObject({ ok: false, reason: 'invalid' })
    expect(w.plain.created).toEqual([])
    expect(w.plain.updated).toEqual([])
    expect(w.onWritten).not.toHaveBeenCalled()
  })

  it('an update with `reminders: null` goes back to the default; `[]` means nobody', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    await w.edit.updateEvent({
      calendarId: 'plain:cal',
      eventId: 'plain:e1',
      event: { ...TIMED, reminders: [] },
    })
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toEqual({ reminders: [] })
    await w.edit.updateEvent({
      calendarId: 'plain:cal',
      eventId: 'plain:e1',
      event: { ...TIMED, reminders: null },
    })
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toBeNull()
    // The source that cannot store reminders was never handed the field.
    expect(w.plain.updated.every((u) => !('reminders' in u.event))).toBe(true)

    await w.edit.updateEvent({
      calendarId: 'storing:cal',
      eventId: 'storing:e9',
      event: { ...TIMED, reminders: null },
    })
    expect(w.storing.updated[0]?.event).toEqual({ ...TIMED, reminders: null })
  })

  it('an update that does not mention reminders leaves the kept choice alone', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    await w.edit.updateEvent({
      calendarId: 'plain:cal',
      eventId: 'plain:e1',
      event: { ...TIMED, title: 'Dentist, moved' },
    })
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toEqual({
      reminders: [{ minutesBefore: 10 }],
    })
  })

  it('a delete removes the kept choice', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    await w.edit.deleteEvent({ calendarId: 'plain:cal', eventId: 'plain:e1' })
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toBeNull()
  })

  it('a move to a calendar that cannot store reminders keeps the ones the source held', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'storing:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 45 }] },
    })
    const moved = await w.edit.moveEvent({
      calendarId: 'storing:cal',
      eventId: 'storing:e1',
      targetCalendarId: 'plain:cal',
    })
    expect(moved).toMatchObject({ ok: true, event: { id: 'plain:e1' } })
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toEqual({
      reminders: [{ minutesBefore: 45 }],
    })
  })

  it("a move carries the hub's own choice to the new id and drops the old row", async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...ALL_DAY, allDayReminder: false },
    })
    await w.edit.moveEvent({
      calendarId: 'plain:cal',
      eventId: 'plain:e1',
      targetCalendarId: 'storing:cal',
    })
    expect(await w.exceptions.get('storing:cal', 'storing:e1')).toEqual({ allDayReminder: false })
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toBeNull()
  })
})

describe('the kept choices over what the sources answer', () => {
  it('the choice of one occurrence wins over the choice of its series', async () => {
    const w = await world()
    await w.exceptions.replace(
      'plain:cal',
      'plain:series',
      { reminders: [{ minutesBefore: 5 }] },
      1,
    )
    await w.exceptions.replace('plain:cal', 'plain:occ2', { reminders: [] }, 1)
    const base = { calendarId: 'plain:cal', title: 'Run', startMs: 1, endMs: 2 }
    const events: CalendarEvent[] = [
      { ...base, id: 'plain:occ1', seriesId: 'plain:series' },
      { ...base, id: 'plain:occ2', seriesId: 'plain:series' },
      { ...base, id: 'plain:other' },
    ]
    const out = overlayReminderChoices(events, await w.exceptions.forCalendars(['plain:cal']))
    expect(out.map((e) => e.reminders)).toEqual([[{ minutesBefore: 5 }], [], undefined])
  })
})

describe('what a write costs and leaves behind (planning#1452 review)', () => {
  const WEEK = 7 * 86_400_000

  it('a second write soon after asks the source for its calendars once less', async () => {
    const w = await world()
    await w.edit.createEvent({ calendarId: 'plain:cal', event: TIMED })
    const afterFirst = w.plain.listed
    await w.edit.createEvent({ calendarId: 'plain:cal', event: TIMED })
    // The writer still checks that the calendar takes the write; the reminder question is answered
    // from what the source said a moment ago.
    expect(w.plain.listed - afterFirst).toBe(afterFirst - 1)
    w.now += CALENDAR_LISTING_FRESH_MS + 1
    const before = w.plain.listed
    await w.edit.createEvent({ calendarId: 'plain:cal', event: TIMED })
    expect(w.plain.listed - before).toBe(afterFirst)
  })

  it('no log line names the calendar or the event', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    // Two writes refused as invalid: the lines that used to name the calendar.
    await w.edit.updateEvent({
      calendarId: 'plain:cal',
      eventId: 'plain:e1',
      event: { ...TIMED, allDayReminder: false },
    })
    await w.edit.createEvent({ calendarId: 'plain:cal', event: { ...TIMED, allDayReminder: true } })
    const lines = JSON.stringify(
      [w.logger.info, w.logger.warn, w.logger.error].flatMap((fn) => vi.mocked(fn).mock.calls),
    )
    expect(lines).toContain('calendar write refused')
    expect(lines).not.toContain('plain:cal')
    expect(lines).not.toContain('plain:e1')
  })

  /** A pass that read the calendar completely and did not find the event. */
  const absent: ReminderChoiceLook = () => ({ kind: 'absent' })

  it('the choice of a single event is forgotten a week after it ended, not before', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    expect((await w.exceptions.review(TIMED.endMs + WEEK, absent)).pruned).toBe(0)
    expect((await w.exceptions.review(TIMED.endMs + WEEK + 1, absent)).pruned).toBe(1)
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toBeNull()
  })

  it('the choice of a series is never forgotten by age', async () => {
    const w = await world()
    w.plain.asSeries = true
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    expect((await w.exceptions.review(TIMED.endMs + 100 * WEEK, absent)).pruned).toBe(0)
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).not.toBeNull()
  })

  it('a choice saved again without knowing what the event is, is no longer forgotten by age', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    // Saved again by a caller that does not know what the event is.
    await w.exceptions.patch('plain:cal', 'plain:e1', { reminders: [{ minutesBefore: 5 }] }, 50)
    expect((await w.exceptions.review(TIMED.endMs + 100 * WEEK, absent)).pruned).toBe(0)
  })

  it('a calendar the pass did not read keeps the choice, however old the event is', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    const look = vi.fn<ReminderChoiceLook>(() => ({ kind: 'unread' }))
    expect(await w.exceptions.review(TIMED.endMs + 100 * WEEK, look)).toEqual({
      pruned: 0,
      refreshed: 0,
    })
    expect(look).toHaveBeenCalledWith('plain:cal', 'plain:e1')
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).not.toBeNull()
  })

  it('an update that only moves the event moves the end its choice is judged on', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    const later = TIMED.endMs + 30 * WEEK
    await w.edit.updateEvent({
      calendarId: 'plain:cal',
      eventId: 'plain:e1',
      event: { ...TIMED, startMs: later - 1_000, endMs: later },
    })
    // A week after the date it USED to have: still wanted.
    expect((await w.exceptions.review(TIMED.endMs + WEEK + 1, absent)).pruned).toBe(0)
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toEqual({
      reminders: [{ minutesBefore: 10 }],
    })
    expect((await w.exceptions.review(later + WEEK + 1, absent)).pruned).toBe(1)
  })

  it('an event read on another date has the end of its choice brought up to date', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    const later = TIMED.endMs + 30 * WEEK
    const seen: ReminderChoiceLook = () => ({ kind: 'present', endMs: later })
    expect(await w.exceptions.review(TIMED.endMs + WEEK + 1, seen)).toEqual({
      pruned: 0,
      refreshed: 1,
    })
    expect(await w.exceptions.review(TIMED.endMs + WEEK + 1, seen)).toEqual({
      pruned: 0,
      refreshed: 0,
    })
    expect((await w.exceptions.review(TIMED.endMs + WEEK + 1, absent)).pruned).toBe(0)
    expect((await w.exceptions.review(later + WEEK + 1, absent)).pruned).toBe(1)
  })

  it('an event read as a series loses its end: its choice is never forgotten by age', async () => {
    const w = await world()
    await w.edit.createEvent({
      calendarId: 'plain:cal',
      event: { ...TIMED, reminders: [{ minutesBefore: 10 }] },
    })
    const series: ReminderChoiceLook = () => ({ kind: 'present', endMs: null })
    expect((await w.exceptions.review(TIMED.endMs + WEEK + 1, series)).refreshed).toBe(1)
    expect((await w.exceptions.review(TIMED.endMs + 100 * WEEK, absent)).pruned).toBe(0)
    expect(await w.exceptions.get('plain:cal', 'plain:e1')).toEqual({
      reminders: [{ minutesBefore: 10 }],
    })
  })

  it('a list of calendars with one that cannot be read right now is not remembered', async () => {
    const w = await world()
    w.plain.blocked = true
    await w.edit.createEvent({ calendarId: 'plain:cal', event: TIMED })
    expect(w.listing.recent('plain', CALENDAR_LISTING_FRESH_MS)).toBeNull()
    w.plain.blocked = false
    await w.edit.updateEvent({ calendarId: 'plain:cal', eventId: 'plain:e1', event: TIMED })
    expect(w.listing.recent('plain', CALENDAR_LISTING_FRESH_MS)?.map((c) => c.id)).toEqual([
      'plain:cal',
    ])
  })
})
