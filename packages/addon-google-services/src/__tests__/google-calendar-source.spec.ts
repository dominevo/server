import { describe, expect, it, vi } from 'vitest'
import {
  createGoogleCalendarApi,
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
  getEvent: async () => ({ id: 'unused' }),
  moveEvent: async () => ({ id: 'unused' }),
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
        storesReminders: true,
        // An account without the event-write grant is never writable.
        writes: [],
        writesBlocked: { reason: 'source-read-only' },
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

  it('lists a calendar of a disconnected broker as blocked, without asking the account', async () => {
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
    const rows = await provider.listCalendars()
    expect(rows.map((r) => [r.id, r.instanceId, r.readBlocked?.reason])).toEqual([
      ['google_001:a@g', 'cal_a', 'sign-in-required'],
    ])
    expect(await provider.listEvents({ startMs: 0, endMs: 1 })).toEqual([])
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
      getEvent: async () => ({ id: 'unused' }),
      moveEvent: async () => ({ id: 'unused' }),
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

  it('reads only popup reminders: the default is absent, e-mail alone is none (planning#1452)', () => {
    const base = {
      id: 'x',
      start: { dateTime: '2026-12-07T10:00:00Z' },
      end: { dateTime: '2026-12-07T11:00:00Z' },
    }
    const calendarDefault = mapGoogleEvent('c', { ...base, reminders: { useDefault: true } })
    expect(calendarDefault !== null && 'reminders' in calendarDefault).toBe(false)
    expect(mapGoogleEvent('c', base)?.reminders).toBeUndefined()
    expect(
      mapGoogleEvent('c', {
        ...base,
        reminders: {
          useDefault: false,
          overrides: [
            { method: 'popup', minutes: 30 },
            { method: 'email', minutes: 60 },
            { method: 'popup', minutes: 10 },
          ],
        },
      })?.reminders,
    ).toEqual([{ minutesBefore: 10 }, { minutesBefore: 30 }])
    expect(
      mapGoogleEvent('c', {
        ...base,
        reminders: { useDefault: false, overrides: [{ method: 'email', minutes: 60 }] },
      })?.reminders,
    ).toEqual([])
    expect(mapGoogleEvent('c', { ...base, reminders: { useDefault: false } })?.reminders).toEqual(
      [],
    )
  })

  it('writes popup reminders and leaves the e-mail reminders of the event alone (planning#1452)', async () => {
    const getEvent = vi.fn(async () => ({
      id: 'e9',
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'email', minutes: 1440 },
          { method: 'popup', minutes: 5 },
        ],
      },
    }))
    const { provider, calls } = setup({ canWrite: true, api: { getEvent } })
    const bodyOf = (index: number): unknown =>
      (calls[index]?.input as { body: { reminders?: unknown } }).body.reminders

    await provider.createEvent?.({
      calendarId: 'google_001:a@g',
      event: { ...timed, reminders: [{ minutesBefore: 15 }] },
    })
    expect(bodyOf(0)).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 15 }] })

    await provider.updateEvent?.({
      calendarId: 'google_001:a@g',
      eventId: 'e9',
      event: { ...timed, reminders: [{ minutesBefore: 20 }] },
    })
    expect(bodyOf(1)).toEqual({
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 1440 },
        { method: 'popup', minutes: 20 },
      ],
    })

    // "Nobody": no popup is left, the e-mail stays.
    await provider.updateEvent?.({
      calendarId: 'google_001:a@g',
      eventId: 'e9',
      event: { ...timed, reminders: [] },
    })
    expect(bodyOf(2)).toEqual({
      useDefault: false,
      overrides: [{ method: 'email', minutes: 1440 }],
    })

    // Back to the calendar's default.
    await provider.updateEvent?.({
      calendarId: 'google_001:a@g',
      eventId: 'e9',
      event: { ...timed, reminders: null },
    })
    expect(bodyOf(3)).toEqual({ useDefault: true })

    // An edit that does not mention reminders does not send the block, and reads nothing first.
    getEvent.mockClear()
    await provider.updateEvent?.({ calendarId: 'google_001:a@g', eventId: 'e9', event: timed })
    expect(bodyOf(4)).toBeUndefined()
    expect(getEvent).not.toHaveBeenCalled()
  })

  it.each([
    [403, 'read-only', 'Sign out and Sign in again'],
    [401, 'read-only', 'Sign out and Sign in again'],
    [400, 'invalid', 'Bad Request'],
    [404, 'not-found', undefined],
    [410, 'not-found', undefined],
  ] as const)('Google %i on a write answers %s', async (status, reason, detail) => {
    const { provider } = setup({
      canWrite: true,
      api: {
        insertEvent: async () => {
          throw new GoogleApiError(status, `Google Calendar API ${status}: Bad Request`)
        },
      },
    })
    const res = await provider.createEvent?.({ calendarId: 'google_001:a@g', event: timed })
    expect(res).toMatchObject({ ok: false, reason })
    if (detail !== undefined) {
      expect(res).toMatchObject({ detail: expect.stringContaining(detail) })
    }
  })

  it('an all-day span of several days round-trips through the Google body and back', () => {
    const multi = {
      title: 'Trip',
      startMs: Date.UTC(2026, 11, 30),
      endMs: Date.UTC(2027, 0, 3),
      allDay: true,
    }
    const body = googleEventBody(multi, 'Europe/Rome')
    expect(body.start.date).toBe('2026-12-30')
    expect(body.end.date).toBe('2027-01-03')
    const back = mapGoogleEvent('cal', {
      id: 'e',
      summary: body.summary,
      start: { date: body.start.date ?? undefined },
      end: { date: body.end.date ?? undefined },
    })
    expect(back).toMatchObject({ allDay: true, startMs: multi.startMs, endMs: multi.endMs })
  })

  it('a timed event across a DST change keeps its instants', () => {
    // Europe/Rome leaves DST on 2026-10-25 03:00 local: 22:00Z -> 02:00Z next day is 4 h of wall clock.
    const draft = {
      title: 'Night shift',
      startMs: Date.parse('2026-10-24T22:00:00Z'),
      endMs: Date.parse('2026-10-25T02:00:00Z'),
    }
    const body = googleEventBody(draft, 'Europe/Rome')
    expect(body.start).toMatchObject({
      dateTime: '2026-10-24T22:00:00.000Z',
      timeZone: 'Europe/Rome',
    })
    const back = mapGoogleEvent('cal', {
      id: 'e',
      summary: body.summary,
      start: { dateTime: body.start.dateTime ?? undefined },
      end: { dateTime: body.end.dateTime ?? undefined },
    })
    expect(back).toMatchObject({ startMs: draft.startMs, endMs: draft.endMs })
    expect(back?.allDay).not.toBe(true)
  })

  it('an owner calendar on an account without calendar.events says why it is read-only', async () => {
    const blocked = (await setup({ canWrite: false }).provider.listCalendars())[0]
    expect(blocked?.writes).toEqual([])
    expect(blocked?.writesBlocked).toMatchObject({ reason: 'reconnect-required' })
    const reader = (await setup({ canWrite: true, role: 'reader' }).provider.listCalendars())[0]
    expect(reader?.writesBlocked).toMatchObject({ reason: 'source-read-only' })
    const writable = (await setup({ canWrite: true }).provider.listCalendars())[0]
    expect(writable?.writesBlocked).toBeUndefined()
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

describe('createGoogleCalendarApi: answers are parsed, not cast', () => {
  const answering = (body: unknown) =>
    createGoogleCalendarApi(async () => 'tok', {
      fetch: (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch,
    })

  it('drops a list item that is not an event and keeps the rest', async () => {
    const api = answering({ items: [{ id: 'ok', summary: 'A' }, { summary: 'no id' }, 7] })
    expect(
      (await api.listEvents({ calendarId: 'c', timeMin: 'a', timeMax: 'b' })).map((e) => e.id),
    ).toEqual(['ok'])
  })

  it('refuses a write answer that carries no event id', async () => {
    const api = answering({ unexpected: true })
    await expect(
      api.insertEvent({
        calendarId: 'c',
        body: { summary: 'x', description: null, location: null, start: {}, end: {} },
      }),
    ).rejects.toThrow()
  })
})

describe('createGoogleCalendarSource: a checked read (planning#1452)', () => {
  const WINDOW = { startMs: Date.UTC(2026, 9, 1), endMs: Date.UTC(2026, 9, 31) }

  function sourceOf(connected: boolean) {
    const api: GoogleCalendarApi = {
      ...NO_WRITES,
      listCalendars: async () => [],
      listEvents: async ({ calendarId }) => {
        if (calendarId === 'broken@g') throw new GoogleApiError(500, 'backend error')
        return [
          { id: 'ev', summary: 'X', start: { date: '2026-10-20' }, end: { date: '2026-10-21' } },
        ]
      },
    }
    return createGoogleCalendarSource({
      logger,
      selectedCalendarIds: () =>
        new Map([
          ['google_001:ok@g', 'cal_ok'],
          ['google_001:broken@g', 'cal_broken'],
        ]),
      accounts: () => [{ brokerId: 'google_001', connected, canWriteEvents: false, api }],
    })
  }

  it('a calendar that answers 500 is named unread; the one that answered is read', async () => {
    const out = await sourceOf(true).listEventsChecked?.({
      ...WINDOW,
      calendarIds: ['google_001:ok@g', 'google_001:broken@g'],
    })
    expect(out?.events.map((e) => e.calendarId)).toEqual(['google_001:ok@g'])
    expect(out?.unread).toEqual([{ calendarId: 'google_001:broken@g', reason: 'unreachable' }])
  })

  it('an account that needs a sign-in, an unselected and an unknown calendar are all unread', async () => {
    const signedOut = await sourceOf(false).listEventsChecked?.({
      ...WINDOW,
      calendarIds: ['google_001:ok@g'],
    })
    expect(signedOut).toEqual({
      events: [],
      unread: [{ calendarId: 'google_001:ok@g', reason: 'sign-in-required' }],
    })
    const strangers = await sourceOf(true).listEventsChecked?.({
      ...WINDOW,
      calendarIds: ['google_001:other@g', 'google_404:ok@g'],
    })
    expect(strangers?.unread).toEqual([
      { calendarId: 'google_001:other@g', reason: 'unreachable' },
      { calendarId: 'google_404:ok@g', reason: 'unreachable' },
    ])
  })
})
