/**
 * Moving an event on Google Calendar (planning#1501). Grounded in the Calendar API reference:
 * `events.move` is `POST .../calendars/{calendarId}/events/{eventId}/move?destination=...`, takes
 * no body, accepts only `default` events, changes the organizer and notifies per `sendUpdates`;
 * an instance carries `recurringEventId`; the 403 reason `forbiddenForNonOrganizer` is the
 * organizer refusal.
 *
 * Disarm: drop the `sendUpdates=none` parameter, the account check, or the event-type check and
 * the matching rows fail.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  GoogleApiError,
  type GoogleCalendarApi,
  createGoogleCalendarApi,
  createGoogleCalendarSource,
  googleEventCarries,
  mapGoogleEvent,
} from '../google-calendar-source.js'

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: vi.fn(),
  error: () => undefined,
} as never

describe('the Calendar API calls', () => {
  function recording() {
    const calls: { url: string; method: string; body: unknown }[] = []
    const api = createGoogleCalendarApi(async () => 'tok', {
      fetch: (async (url: string, init: RequestInit = {}) => {
        calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body })
        return new Response(JSON.stringify({ id: 'e1', summary: 'X' }), { status: 200 })
      }) as typeof fetch,
    })
    return { api, calls }
  }

  it('moves with POST, a destination, no guest mail and no body', async () => {
    const { api, calls } = recording()
    await api.moveEvent({ calendarId: 'a@g', eventId: 'e1', destinationCalendarId: 'b@g' })
    expect(calls).toHaveLength(1)
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/calendar/v3/calendars/a%40g/events/e1/move')
    expect(url.searchParams.get('destination')).toBe('b@g')
    expect(url.searchParams.get('sendUpdates')).toBe('none')
    expect(calls[0]).toMatchObject({ method: 'POST', body: undefined })
  })

  it('reads one event with GET', async () => {
    const { api, calls } = recording()
    await api.getEvent({ calendarId: 'a@g', eventId: 'e1' })
    expect(calls[0]).toMatchObject({ method: 'GET' })
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/calendar/v3/calendars/a%40g/events/e1')
  })
})

describe('series and extras', () => {
  const times = {
    start: { dateTime: '2026-12-07T10:00:00Z' },
    end: { dateTime: '2026-12-07T11:00:00Z' },
  }

  it('an instance names its series; the recurring event is its own series; a single event has none', () => {
    expect(
      mapGoogleEvent('c', { id: 'e_20261207', recurringEventId: 'e', ...times })?.seriesId,
    ).toBe('e')
    expect(
      mapGoogleEvent('c', { id: 'e', recurrence: ['RRULE:FREQ=WEEKLY'], ...times })?.seriesId,
    ).toBe('e')
    expect(mapGoogleEvent('c', { id: 'x', ...times })?.seriesId).toBeUndefined()
  })

  it('names only the extras the event really has', () => {
    expect(googleEventCarries({ id: 'x' })).toEqual([])
    // the calendar's own entry is not a guest
    expect(googleEventCarries({ id: 'x', attendees: [{ self: true }] })).toEqual([])
    expect(googleEventCarries({ id: 'x', attendees: [{ self: true }, {}] })).toEqual(['guests'])
    // the calendar's default reminders are the calendar's, not the event's
    expect(
      googleEventCarries({ id: 'x', reminders: { useDefault: true, overrides: [{}] } }),
    ).toEqual([])
    expect(
      googleEventCarries({ id: 'x', reminders: { useDefault: false, overrides: [] } }),
    ).toEqual([])
    // a popup reminder travels with the event (planning#1452); an e-mail one does not
    expect(
      googleEventCarries({
        id: 'x',
        reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
      }),
    ).toEqual([])
    expect(
      googleEventCarries({
        id: 'x',
        reminders: { useDefault: false, overrides: [{ method: 'email', minutes: 10 }] },
      }),
    ).toEqual(['reminders'])
    expect(googleEventCarries({ id: 'x', visibility: 'default', transparency: 'opaque' })).toEqual(
      [],
    )
    expect(googleEventCarries({ id: 'x', visibility: 'private' })).toEqual(['private'])
    expect(googleEventCarries({ id: 'x', visibility: 'confidential' })).toEqual(['private'])
    expect(googleEventCarries({ id: 'x', transparency: 'transparent' })).toEqual(['free'])
    expect(googleEventCarries({ id: 'x', colorId: '5' })).toEqual(['colour'])
    expect(googleEventCarries({ id: 'x', attachments: [{}] })).toEqual(['attachments'])
    expect(googleEventCarries({ id: 'x', hangoutLink: 'https://meet.example/abc' })).toEqual([
      'video-link',
    ])
    expect(googleEventCarries({ id: 'x', conferenceData: { entryPoints: [] } })).toEqual([
      'video-link',
    ])
  })
})

describe('createGoogleCalendarSource: getEvent and moveEvent', () => {
  const times = {
    start: { dateTime: '2026-12-07T10:00:00Z' },
    end: { dateTime: '2026-12-07T11:00:00Z' },
  }

  function setup(options: {
    readonly api?: Partial<GoogleCalendarApi>
    readonly roles?: Readonly<Record<string, string>>
    readonly otherAccount?: boolean
    readonly unselectedTarget?: boolean
  }) {
    const moves: unknown[] = []
    const roles = options.roles ?? { 'a@g': 'owner', 'b@g': 'writer', 'c@g': 'owner' }
    const api: GoogleCalendarApi = {
      listCalendars: async () =>
        Object.entries(roles).map(([id, accessRole]) => ({ id, summary: id, accessRole })),
      listEvents: async () => [],
      insertEvent: async () => ({ id: 'unused' }),
      patchEvent: async () => ({ id: 'unused' }),
      deleteEvent: async () => undefined,
      getEvent: async ({ eventId }) => ({ id: eventId, summary: 'Dentist', ...times }),
      moveEvent: async (input) => {
        moves.push(input)
        return { id: input.eventId, summary: 'Dentist', ...times }
      },
      ...options.api,
    }
    const selected = new Map([
      ['google_001:a@g', 'cal_a'],
      ...(options.unselectedTarget === true ? [] : [['google_001:b@g', 'cal_b'] as const]),
      ['google_002:c@g', 'cal_c'],
    ])
    const provider = createGoogleCalendarSource({
      logger,
      selectedCalendarIds: (brokerId) =>
        new Map([...selected].filter(([id]) => id.startsWith(`${brokerId}:`))),
      accounts: () => [
        { brokerId: 'google_001', connected: true, canWriteEvents: true, api },
        { brokerId: 'google_002', connected: true, canWriteEvents: true, api },
      ],
    })
    return { provider, moves }
  }

  const MOVE = {
    calendarId: 'google_001:a@g',
    eventId: 'e1',
    targetCalendarId: 'google_001:b@g',
  }

  it('getEvent answers the event, its series and what it carries', async () => {
    const { provider } = setup({
      api: {
        getEvent: async () => ({
          id: 'e1_20261207',
          recurringEventId: 'e1',
          attendees: [{}],
          ...times,
        }),
      },
    })
    expect(
      await provider.getEvent?.({ calendarId: 'google_001:a@g', eventId: 'e1_20261207' }),
    ).toMatchObject({
      ok: true,
      event: { id: 'e1_20261207', calendarId: 'google_001:a@g', seriesId: 'e1' },
      carries: ['guests'],
    })
  })

  it('getEvent refuses an event type the API does not move, as invalid (never a flattened copy)', async () => {
    const { provider } = setup({
      api: { getEvent: async () => ({ id: 'b1', eventType: 'birthday', ...times }) },
    })
    expect(
      await provider.getEvent?.({ calendarId: 'google_001:a@g', eventId: 'b1' }),
    ).toMatchObject({
      ok: false,
      reason: 'invalid',
      detail: expect.stringContaining('birthday'),
    })
  })

  it('getEvent answers a missing event as not-found', async () => {
    const { provider } = setup({
      api: {
        getEvent: async () => {
          throw new GoogleApiError(404, 'Google Calendar API 404: Not Found')
        },
      },
    })
    expect(
      await provider.getEvent?.({ calendarId: 'google_001:a@g', eventId: 'gone' }),
    ).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
  })

  it('moves inside one account with the Google ids and answers the event in the target', async () => {
    const { provider, moves } = setup({})
    expect(await provider.moveEvent?.(MOVE)).toMatchObject({
      ok: true,
      event: { id: 'e1', calendarId: 'google_001:b@g' },
    })
    expect(moves).toEqual([{ calendarId: 'a@g', eventId: 'e1', destinationCalendarId: 'b@g' }])
  })

  it('answers unsupported, sending nothing, for another account, an unimported target or a read-only calendar', async () => {
    const other = setup({})
    expect(
      await other.provider.moveEvent?.({ ...MOVE, targetCalendarId: 'google_002:c@g' }),
    ).toMatchObject({ ok: false, reason: 'unsupported' })
    const unimported = setup({ unselectedTarget: true })
    expect(await unimported.provider.moveEvent?.(MOVE)).toMatchObject({
      ok: false,
      reason: 'unsupported',
    })
    const reader = setup({ roles: { 'a@g': 'owner', 'b@g': 'reader' } })
    expect(await reader.provider.moveEvent?.(MOVE)).toMatchObject({
      ok: false,
      reason: 'unsupported',
    })
    expect([...other.moves, ...unimported.moves, ...reader.moves]).toEqual([])
  })

  it.each([
    [403, 'Forbidden: forbiddenForNonOrganizer', 'not-organizer'],
    [403, 'Forbidden: insufficientPermissions', 'read-only'],
    [404, 'Not Found', 'not-found'],
    [400, 'Bad Request', 'invalid'],
    [409, 'Conflict', 'source-failed'],
    [429, 'Rate Limit Exceeded', 'source-failed'],
  ] as const)('a definite Google %i (%s) answers %s instead of throwing', async (status, text, reason) => {
    const { provider } = setup({
      api: {
        moveEvent: async () => {
          throw new GoogleApiError(status, `Google Calendar API ${status}: ${text}`)
        },
      },
    })
    const result = await provider.moveEvent?.(MOVE)
    expect(result).toMatchObject({ ok: false, reason })
    if (reason === 'not-organizer') {
      expect(result).toMatchObject({ detail: expect.not.stringContaining('Sign in again') })
    }
  })

  it('a Google 408 is a timeout, not a definite refusal: it propagates on a move', async () => {
    const { provider } = setup({
      api: {
        moveEvent: async () => {
          throw new GoogleApiError(408, 'Google Calendar API 408: Request Timeout')
        },
      },
    })
    await expect(provider.moveEvent?.(MOVE)).rejects.toThrow(/408/)
  })

  it('the structured Google reason decides not-organizer on a move; the text is only a fallback', async () => {
    const byReason = setup({
      api: {
        moveEvent: async () => {
          throw new GoogleApiError(
            403,
            'Google Calendar API 403: Forbidden',
            'forbiddenForNonOrganizer',
          )
        },
      },
    })
    expect(await byReason.provider.moveEvent?.(MOVE)).toMatchObject({
      ok: false,
      reason: 'not-organizer',
    })
    const other = setup({
      api: {
        moveEvent: async () => {
          throw new GoogleApiError(
            403,
            'Google Calendar API 403: not the organizer',
            'insufficientPermissions',
          )
        },
      },
    })
    expect(await other.provider.moveEvent?.(MOVE)).toMatchObject({ ok: false, reason: 'read-only' })
  })

  it('the API error carries the reason of the parsed error body', async () => {
    const api = createGoogleCalendarApi(async () => 'tok', {
      fetch: (async () =>
        new Response(
          JSON.stringify({ error: { errors: [{ reason: 'forbiddenForNonOrganizer' }] } }),
          { status: 403 },
        )) as typeof fetch,
    })
    const err = await api.getEvent({ calendarId: 'a', eventId: 'e' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GoogleApiError)
    expect(err instanceof GoogleApiError && err.reason).toBe('forbiddenForNonOrganizer')
  })

  it('a 403 that names the organizer stays read-only with the sign-in hint on a plain write', async () => {
    for (const reason of [undefined, 'forbiddenForNonOrganizer']) {
      const { provider } = setup({
        api: {
          patchEvent: async () => {
            throw new GoogleApiError(
              403,
              'Google Calendar API 403: only the organizer may change this',
              reason,
            )
          },
        },
      })
      expect(
        await provider.updateEvent?.({
          calendarId: 'google_001:a@g',
          eventId: 'e1',
          event: { title: 'x', startMs: 1, endMs: 2 },
        }),
      ).toMatchObject({
        ok: false,
        reason: 'read-only',
        detail: expect.stringContaining('Sign in again'),
      })
    }
  })

  it('a Google 5xx still propagates: the outcome is unknown', async () => {
    const { provider } = setup({
      api: {
        moveEvent: async () => {
          throw new GoogleApiError(503, 'Google Calendar API 503: unavailable')
        },
      },
    })
    await expect(provider.moveEvent?.(MOVE)).rejects.toThrow(/503/)
  })

  it('a definite 4xx on a plain write is typed too (it was thrown before)', async () => {
    const { provider } = setup({
      api: {
        insertEvent: async () => {
          throw new GoogleApiError(409, 'Google Calendar API 409: Conflict')
        },
      },
    })
    expect(
      await provider.createEvent?.({
        calendarId: 'google_001:a@g',
        event: { title: 'x', startMs: 1, endMs: 2 },
      }),
    ).toMatchObject({ ok: false, reason: 'source-failed' })
  })
})
