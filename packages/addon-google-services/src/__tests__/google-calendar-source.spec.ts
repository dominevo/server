import { describe, expect, it, vi } from 'vitest'
import {
  createGoogleCalendarSource,
  mapGoogleEvent,
  googleEventBody,
  GoogleApiError,
  type GoogleCalendarApi,
} from '../google-calendar-source.js'

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: vi.fn(),
  error: () => undefined,
} as never

const NO_WRITES = {
  insertEvent: async () => ({ id: 'unused' }),
  patchEvent: async () => ({ id: 'unused' }),
  deleteEvent: async () => undefined,
}

describe('mapGoogleEvent', () => {
  it('maps all-day events with exclusive end date', () => {
    const ev = mapGoogleEvent('cal1', {
      id: 'e1',
      summary: 'Holiday',
      start: { date: '2026-10-15' },
      end: { date: '2026-10-16' },
    })
    expect(ev).toMatchObject({
      id: 'e1',
      calendarId: 'cal1',
      title: 'Holiday',
      allDay: true,
      startMs: Date.parse('2026-10-15T00:00:00.000Z'),
      endMs: Date.parse('2026-10-16T00:00:00.000Z'),
    })
  })

  it('maps timed events', () => {
    const ev = mapGoogleEvent('cal1', {
      id: 'e2',
      summary: 'Meet',
      start: { dateTime: '2026-10-15T10:00:00Z' },
      end: { dateTime: '2026-10-15T11:00:00Z' },
    })
    expect(ev?.allDay).toBe(false)
    expect(ev?.startMs).toBe(Date.parse('2026-10-15T10:00:00Z'))
  })
})

describe('createGoogleCalendarSource', () => {
  function apiFor(calendars: { id: string; summary: string }[]): GoogleCalendarApi {
    return {
      ...NO_WRITES,
      listCalendars: async () => calendars,
      listEvents: async ({ calendarId }) => [
        {
          id: `${calendarId}-ev`,
          summary: 'X',
          start: { date: '2026-10-20' },
          end: { date: '2026-10-21' },
        },
      ],
    }
  }

  it('empty selection imports nothing', async () => {
    const provider = createGoogleCalendarSource({
      logger,
      selectedCalendarIds: () => new Map(),
      accounts: () => [
        {
          brokerId: 'google_001',
          connected: true,
          canWriteEvents: false,
          api: apiFor([
            { id: 'a@g', summary: 'Personal' },
            { id: 'b@g', summary: 'Work' },
          ]),
        },
      ],
    })
    expect(await provider.listCalendars()).toEqual([])
  })

  it('stamps ids and filters by selected stamped set', async () => {
    const provider = createGoogleCalendarSource({
      logger,
      selectedCalendarIds: () => new Map([['google_001:a@g', 'cal_a']]),
      accounts: () => [
        {
          brokerId: 'google_001',
          connected: true,
          canWriteEvents: false,
          api: apiFor([
            { id: 'a@g', summary: 'Personal' },
            { id: 'b@g', summary: 'Work' },
          ]),
        },
      ],
    })
    const list = await provider.listCalendars()
    expect(list).toEqual([
      {
        id: 'google_001:a@g',
        instanceId: 'cal_a',
        name: 'Personal',
        source: 'addon',
        enabled: true,
        // An account without the event-write grant is never writable.
        writes: [],
      },
    ])
  })

  it('aggregates two brokers under one stamped selection', async () => {
    const provider = createGoogleCalendarSource({
      logger,
      selectedCalendarIds: () =>
        new Map([
          ['google_001:a@g', 'cal_a'],
          ['google_002:c@g', 'cal_c'],
          ['google_002:shared@g', 'cal_s'],
        ]),
      accounts: () => [
        {
          brokerId: 'google_001',
          connected: true,
          canWriteEvents: false,
          api: apiFor([
            { id: 'a@g', summary: 'A' },
            { id: 'shared@g', summary: 'Shared-1' },
          ]),
        },
        {
          brokerId: 'google_002',
          connected: true,
          canWriteEvents: false,
          api: apiFor([
            { id: 'c@g', summary: 'C' },
            { id: 'shared@g', summary: 'Shared-2' },
          ]),
        },
      ],
    })
    const list = await provider.listCalendars()
    expect(list.map((c) => c.id).toSorted()).toEqual([
      'google_001:a@g',
      'google_002:c@g',
      'google_002:shared@g',
    ])
  })

  it('filters listEvents by intersection of request and selection', async () => {
    const provider = createGoogleCalendarSource({
      logger,
      selectedCalendarIds: () =>
        new Map([
          ['google_001:a@g', 'cal_a'],
          ['google_001:b@g', 'cal_b'],
        ]),
      accounts: () => [
        {
          brokerId: 'google_001',
          connected: true,
          canWriteEvents: false,
          api: apiFor([
            { id: 'a@g', summary: 'A' },
            { id: 'b@g', summary: 'B' },
          ]),
        },
      ],
    })
    const events = await provider.listEvents({
      calendarIds: ['google_001:b@g'],
      startMs: 0,
      endMs: Date.parse('2026-12-01'),
    })
    expect(events).toHaveLength(1)
    expect(events[0]?.calendarId).toBe('google_001:b@g')
  })

  it('skips disconnected brokers', async () => {
    const provider = createGoogleCalendarSource({
      logger,
      selectedCalendarIds: () => new Map([['google_001:a@g', 'cal_a']]),
      accounts: () => [
        {
          brokerId: 'google_001',
          connected: false,
          canWriteEvents: false,
          api: apiFor([{ id: 'a@g', summary: 'A' }]),
        },
      ],
    })
    expect(await provider.listCalendars()).toEqual([])
  })

  it('two instances: a selection on A is invisible on B', async () => {
    const byBroker = new Map([
      [
        'google_001',
        new Map([
          ['google_001:a@g', 'cal_a'],
          ['google_002:b@g', 'cal_b'],
        ]),
      ],
      ['google_002', new Map<string, string>()],
    ])
    const provider = createGoogleCalendarSource({
      logger,
      selectedCalendarIds: (brokerId) => byBroker.get(brokerId) ?? new Map(),
      accounts: () =>
        ['google_001', 'google_002'].map((brokerId) => ({
          brokerId,
          connected: true,
          canWriteEvents: false,
          api: apiFor([
            { id: 'a@g', summary: 'A' },
            { id: 'b@g', summary: 'B' },
          ]),
        })),
    })
    // B selected nothing of its own: A's set naming B's calendar does not select it on B.
    expect((await provider.listCalendars()).map((c) => c.id)).toEqual(['google_001:a@g'])
    const events = await provider.listEvents({ startMs: 0, endMs: Date.parse('2026-12-01') })
    expect(events.map((e) => e.calendarId)).toEqual(['google_001:a@g'])
  })
})

describe('createGoogleCalendarSource: every calendar names the record that owns it', () => {
  it('stamps the id of the record that imports the calendar', async () => {
    const provider = createGoogleCalendarSource({
      logger,
      selectedCalendarIds: () => new Map([['google_001:a@g', 'cal_xyz']]),
      accounts: () => [
        {
          brokerId: 'google_001',
          connected: true,
          canWriteEvents: false,
          api: {
            ...NO_WRITES,
            listCalendars: async () => [{ id: 'a@g', summary: 'A' }],
            listEvents: async () => [],
          },
        },
      ],
    })
    expect((await provider.listCalendars()).map((c) => c.instanceId)).toEqual(['cal_xyz'])
  })
})

describe('createGoogleCalendarSource: event writes (planning#1393)', () => {
  const START = Date.parse('2026-12-07T10:00:00Z')
  const timed = { title: 'Dentist', startMs: START, endMs: START + 3_600_000, location: 'Via Roma' }
  const allDay = {
    title: 'Holiday',
    startMs: Date.UTC(2026, 11, 25),
    endMs: Date.UTC(2026, 11, 26),
    allDay: true,
  }

  function setup(opts: { canWrite: boolean; role?: string; api?: Partial<GoogleCalendarApi> }) {
    const calls: { op: string; input: unknown }[] = []
    const api: GoogleCalendarApi = {
      listCalendars: async () => [{ id: 'a@g', summary: 'A', accessRole: opts.role ?? 'owner' }],
      listEvents: async () => [],
      insertEvent: async (input) => {
        calls.push({ op: 'insert', input })
        return {
          id: 'new1',
          summary: input.body.summary,
          start: { dateTime: input.body.start.dateTime ?? undefined },
          end: { dateTime: input.body.end.dateTime ?? undefined },
        }
      },
      patchEvent: async (input) => {
        calls.push({ op: 'patch', input })
        return {
          id: input.eventId,
          summary: input.body.summary,
          start: { date: '2026-12-25' },
          end: { date: '2026-12-26' },
        }
      },
      deleteEvent: async (input) => {
        calls.push({ op: 'delete', input })
      },
      ...opts.api,
    }
    const provider = createGoogleCalendarSource({
      logger,
      timeZone: () => 'Europe/Rome',
      selectedCalendarIds: () => new Map([['google_001:a@g', 'cal_a']]),
      accounts: () => [
        { brokerId: 'google_001', connected: true, canWriteEvents: opts.canWrite, api },
      ],
    })
    return { provider, calls }
  }

  it('maps a timed draft to dateTime + the hub zone, and an all-day draft to exclusive dates', () => {
    expect(googleEventBody(timed, 'Europe/Rome')).toEqual({
      summary: 'Dentist',
      description: null,
      location: 'Via Roma',
      start: { dateTime: '2026-12-07T10:00:00.000Z', timeZone: 'Europe/Rome', date: null },
      end: { dateTime: '2026-12-07T11:00:00.000Z', timeZone: 'Europe/Rome', date: null },
    })
    expect(googleEventBody(allDay, 'Europe/Rome')).toMatchObject({
      start: { date: '2026-12-25', dateTime: null },
      end: { date: '2026-12-26', dateTime: null },
    })
  })

  it('declares all three writes only for an owner/writer calendar on a write-capable account', async () => {
    expect((await setup({ canWrite: true }).provider.listCalendars())[0]?.writes).toEqual([
      'create',
      'update',
      'delete',
    ])
    expect(
      (await setup({ canWrite: true, role: 'writer' }).provider.listCalendars())[0]?.writes,
    ).toHaveLength(3)
    for (const role of ['reader', 'freeBusyReader']) {
      expect((await setup({ canWrite: true, role }).provider.listCalendars())[0]?.writes).toEqual(
        [],
      )
    }
  })

  it('an account connected with the old read-only scope declares no writes and refuses to write', async () => {
    const { provider, calls } = setup({ canWrite: false })
    expect((await provider.listCalendars())[0]?.writes).toEqual([])
    expect(
      await provider.createEvent?.({ calendarId: 'google_001:a@g', event: timed }),
    ).toMatchObject({
      ok: false,
      reason: 'read-only',
      detail: expect.stringContaining('Sign in again'),
    })
    expect(calls).toEqual([])
  })

  it('create inserts and answers the stamped event; update patches; delete deletes', async () => {
    const { provider, calls } = setup({ canWrite: true })
    const created = await provider.createEvent?.({ calendarId: 'google_001:a@g', event: timed })
    expect(created).toMatchObject({
      ok: true,
      event: { id: 'new1', calendarId: 'google_001:a@g', title: 'Dentist' },
    })
    const updated = await provider.updateEvent?.({
      calendarId: 'google_001:a@g',
      eventId: 'e9',
      event: allDay,
    })
    expect(updated).toMatchObject({ ok: true, event: { id: 'e9', allDay: true } })
    expect(await provider.deleteEvent?.({ calendarId: 'google_001:a@g', eventId: 'e9' })).toEqual({
      ok: true,
    })
    expect(calls.map((c) => [c.op, (c.input as { calendarId: string }).calendarId])).toEqual([
      ['insert', 'a@g'],
      ['patch', 'a@g'],
      ['delete', 'a@g'],
    ])
    expect(calls[1]?.input).toMatchObject({ eventId: 'e9' })
  })

  it('a 404 / 410 from Google is not-found; another failure propagates', async () => {
    const gone = setup({
      canWrite: true,
      api: {
        deleteEvent: async () => {
          throw new GoogleApiError(410, 'Resource has been deleted')
        },
      },
    })
    expect(
      await gone.provider.deleteEvent?.({ calendarId: 'google_001:a@g', eventId: 'e' }),
    ).toMatchObject({ ok: false, reason: 'not-found' })
    const broken = setup({
      canWrite: true,
      api: {
        deleteEvent: async () => {
          throw new GoogleApiError(500, 'boom')
        },
      },
    })
    await expect(
      broken.provider.deleteEvent?.({ calendarId: 'google_001:a@g', eventId: 'e' }),
    ).rejects.toThrow(/boom/)
  })
})
