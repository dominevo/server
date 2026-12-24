import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  type HaCalendarManager,
  createHaCalendarSource,
  extractEvents,
  formatHaError,
  mapEvent,
  parseHaDate,
} from '../ha-calendar-source.js'
import type { PublishTargetHa } from '../ha-integration-manager.js'
import type { HaEntityState } from '../ha-types.js'

/** A stand-in for the one call the source makes to Home Assistant. */
type PublishMock = ReturnType<typeof vi.fn<HaCalendarManager['publish']>>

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

describe('parseHaDate', () => {
  it('parses all-day, ISO, and HA space-separated datetimes', () => {
    expect(parseHaDate('2024-03-10')).toBe(Date.UTC(2024, 2, 10))
    expect(parseHaDate('2024-03-10T19:00:00+00:00')).toBe(Date.parse('2024-03-10T19:00:00+00:00'))
    expect(parseHaDate('2024-03-10 19:00:00')).toBe(Date.parse('2024-03-10T19:00:00'))
  })

  it('rejects empty / non-string', () => {
    expect(parseHaDate('')).toBeNull()
    expect(parseHaDate(null)).toBeNull()
  })
})

describe('mapEvent all-day', () => {
  it('keeps a one-day event as UTC midnight to the next UTC midnight (exclusive end)', () => {
    const ev = mapEvent('calendar.a', { start: '2026-10-15', end: '2026-10-16', summary: 'x' }, 0)
    expect(ev?.startMs).toBe(Date.UTC(2026, 9, 15))
    expect(ev?.endMs).toBe(Date.UTC(2026, 9, 16))
    expect(ev?.allDay).toBe(true)
  })
})

describe('extractEvents', () => {
  it('reads get_events response keyed by entity id', () => {
    const result = {
      response: {
        'calendar.work': {
          events: [
            { summary: 'Standup', start: '2024-03-10T09:00:00Z', end: '2024-03-10T09:15:00Z' },
          ],
        },
        'calendar.home': {
          events: [
            { summary: 'Dinner', start: '2024-03-10T19:00:00Z', end: '2024-03-10T20:00:00Z' },
          ],
        },
      },
    }
    expect(extractEvents(result, 'calendar.work')).toHaveLength(1)
    expect(extractEvents(result, 'calendar.work')[0]?.['summary']).toBe('Standup')
    expect(extractEvents(result, 'calendar.missing')).toEqual([])
  })

  it('does not steal another calendar when the key is present but empty', () => {
    const result = {
      response: {
        'calendar.work': { events: [] },
        'calendar.home': {
          events: [
            { summary: 'Dinner', start: '2024-03-10T19:00:00Z', end: '2024-03-10T20:00:00Z' },
          ],
        },
      },
    }
    expect(extractEvents(result, 'calendar.work')).toEqual([])
  })
})

describe('mapEvent', () => {
  it('maps string start/end from get_events', () => {
    const ev = mapEvent(
      'calendar.work',
      { summary: 'Standup', start: '2024-03-10T09:00:00Z', end: '2024-03-10T09:15:00Z' },
      0,
    )
    expect(ev?.title).toBe('Standup')
    expect(ev?.startMs).toBe(Date.parse('2024-03-10T09:00:00Z'))
    expect(ev?.calendarId).toBe('calendar.work')
  })

  it('maps nested dateTime objects (legacy shape)', () => {
    const ev = mapEvent(
      'calendar.work',
      {
        summary: 'Legacy',
        start: { dateTime: '2024-03-10T09:00:00Z' },
        end: { dateTime: '2024-03-10T10:00:00Z' },
      },
      0,
    )
    expect(ev?.title).toBe('Legacy')
  })
})

describe('formatHaError', () => {
  it('stringifies HA plain-object rejections', () => {
    expect(formatHaError({ code: 'unknown_service', message: 'Service not found.' })).toBe(
      'unknown_service: Service not found.',
    )
    expect(formatHaError(new Error('boom'))).toBe('boom')
  })
})

describe('createHaCalendarSource listEvents', () => {
  it('calls calendar.get_events once for all entity ids', async () => {
    const publish = vi.fn(async (_target: PublishTargetHa, _payload: unknown) => ({
      response: {
        'calendar.a': {
          events: [{ summary: 'A', start: '2024-03-10T09:00:00Z', end: '2024-03-10T10:00:00Z' }],
        },
        'calendar.b': {
          events: [{ summary: 'B', start: '2024-03-10T11:00:00Z', end: '2024-03-10T12:00:00Z' }],
        },
      },
    }))
    const source = createHaCalendarSource({
      brokers: {
        listManagers: () => [
          {
            brokerId: 'ha_001',
            manager: {
              statesAreLive: () => true,
              snapshotAllStates: () => ({
                'calendar.a': {
                  entity_id: 'calendar.a',
                  state: 'off',
                  attributes: {},
                  last_changed: '',
                  last_updated: '',
                  context: { id: 'x', parent_id: null, user_id: null },
                },
                'calendar.b': {
                  entity_id: 'calendar.b',
                  state: 'unavailable',
                  attributes: {},
                  last_changed: '',
                  last_updated: '',
                  context: { id: 'y', parent_id: null, user_id: null },
                },
                'sensor.x': {
                  entity_id: 'sensor.x',
                  state: '1',
                  attributes: {},
                  last_changed: '',
                  last_updated: '',
                  context: { id: 'z', parent_id: null, user_id: null },
                },
              }),
              publish,
            },
          },
        ],
      },
      selectedCalendarIds: () =>
        new Map([
          ['calendar.a', 'cal_a'],
          ['calendar.b', 'cal_b'],
        ]),
      logger: quietLogger(),
    })

    const events = await source.listEvents({
      startMs: Date.parse('2024-03-01T00:00:00Z'),
      endMs: Date.parse('2024-03-31T00:00:00Z'),
    })

    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0]?.[0]).toMatchObject({
      domain: 'calendar',
      service: 'get_events',
      returnResponse: true,
    })
    expect(publish.mock.calls[0]?.[0]?.entityId).toEqual(['calendar.a', 'calendar.b'])
    expect(events.map((e) => e.title).sort()).toEqual(['A', 'B'])
  })
})

describe('createHaCalendarSource: the selection is per broker', () => {
  const state = (id: string) => ({
    entity_id: id,
    state: 'off',
    attributes: {},
    last_changed: '',
    last_updated: '',
    context: { id: 'x', parent_id: null, user_id: null },
  })
  const manager = (publish: PublishMock): HaCalendarManager => ({
    statesAreLive: () => true,
    snapshotAllStates: () => ({ 'calendar.shared': state('calendar.shared') }),
    publish,
  })

  it('a calendar picked on A is not imported from B, though B has the same entity id', async () => {
    const publishA = vi.fn(async () => ({ response: {} }))
    const publishB = vi.fn(async () => ({ response: {} }))
    const source = createHaCalendarSource({
      brokers: {
        listManagers: () => [
          { brokerId: 'ha_a', manager: manager(publishA) },
          { brokerId: 'ha_b', manager: manager(publishB) },
        ],
      },
      selectedCalendarIds: (brokerId) =>
        brokerId === 'ha_a' ? new Map([['calendar.shared', 'cal_a']]) : new Map(),
      logger: quietLogger(),
    })
    const range = { startMs: 0, endMs: 1000 }
    await source.listEvents(range)
    expect(publishA).toHaveBeenCalledTimes(1)
    expect(publishB).not.toHaveBeenCalled()
    expect((await source.listCalendars()).length).toBe(1)
  })
})

describe('createHaCalendarSource: every calendar names the record that owns it', () => {
  const state = {
    entity_id: 'calendar.home',
    state: 'off',
    attributes: {},
    last_changed: '',
    last_updated: '',
    context: { id: 'x', parent_id: null, user_id: null },
  }
  const manager = {
    statesAreLive: () => true,
    snapshotAllStates: () => ({ 'calendar.home': state }),
    publish: vi.fn(),
  }

  it('two connections that share an entity id answer it with their own record id', async () => {
    const source = createHaCalendarSource({
      brokers: {
        listManagers: () => [
          { brokerId: 'ha_a', manager },
          { brokerId: 'ha_b', manager },
        ],
      },
      selectedCalendarIds: (brokerId) =>
        new Map([['calendar.home', brokerId === 'ha_a' ? 'cal_a' : 'cal_b']]),
      logger: quietLogger(),
    })
    expect((await source.listCalendars()).map((c) => c.instanceId)).toEqual(['cal_a', 'cal_b'])
  })
})

describe('createHaCalendarSource writes (planning#1393)', () => {
  const state = (id: string, supportedFeatures?: number) => ({
    entity_id: id,
    state: 'off',
    attributes: supportedFeatures === undefined ? {} : { supported_features: supportedFeatures },
    last_changed: '',
    last_updated: '',
    context: { id: 'x', parent_id: null, user_id: null },
  })

  function sourceOf(publish: PublishMock) {
    return createHaCalendarSource({
      brokers: {
        listManagers: () => [
          {
            brokerId: 'ha_a',
            manager: {
              statesAreLive: () => true,
              snapshotAllStates: () => ({
                'calendar.family': state('calendar.family', 7),
                'calendar.holidays': state('calendar.holidays', 0),
                'calendar.unsaid': state('calendar.unsaid'),
              }),
              publish,
            },
          },
        ],
      },
      selectedCalendarIds: () =>
        new Map([
          ['calendar.family', 'i1'],
          ['calendar.holidays', 'i2'],
          ['calendar.unsaid', 'i3'],
        ]),
      logger: quietLogger(),
    })
  }

  it('lists `create` writes only for an entity that declares CREATE_EVENT', async () => {
    const list = await sourceOf(vi.fn()).listCalendars()
    expect(list.map((c) => [c.id, c.writes])).toEqual([
      ['calendar.family', ['create']],
      ['calendar.holidays', []],
      ['calendar.unsaid', []],
    ])
  })

  it('creates a timed event through calendar.create_event on that entity', async () => {
    const publish = vi.fn(async () => ({}))
    const start = Date.parse('2026-12-07T09:00:00Z')
    const r = await sourceOf(publish).createEvent?.({
      calendarId: 'calendar.family',
      event: { title: 'Dentist', startMs: start, endMs: start + 3_600_000, location: 'Roma' },
    })
    expect(r).toEqual({ ok: true })
    expect(publish).toHaveBeenCalledWith(
      { domain: 'calendar', service: 'create_event', entityId: 'calendar.family' },
      {
        summary: 'Dentist',
        start_date_time: '2026-12-07T09:00:00.000Z',
        end_date_time: '2026-12-07T10:00:00.000Z',
        location: 'Roma',
      },
    )
  })

  it('creates an all-day event with dates, end exclusive', async () => {
    const publish = vi.fn(async (_target: PublishTargetHa, _payload: unknown) => ({}))
    const start = Date.UTC(2026, 11, 8)
    await sourceOf(publish).createEvent?.({
      calendarId: 'calendar.family',
      event: { title: 'Holiday', startMs: start, endMs: start + 86_400_000, allDay: true },
    })
    expect(publish.mock.calls[0]?.[1]).toEqual({
      summary: 'Holiday',
      start_date: '2026-12-08',
      end_date: '2026-12-09',
    })
  })

  it('refuses read-only on an entity without CREATE_EVENT, and does not call HA', async () => {
    const publish = vi.fn(async () => ({}))
    const r = await sourceOf(publish).createEvent?.({
      calendarId: 'calendar.holidays',
      event: { title: 'x', startMs: 1, endMs: 2 },
    })
    expect(r).toMatchObject({ ok: false, reason: 'read-only' })
    expect(publish).not.toHaveBeenCalled()
  })

  it('answers source-failed with the HA message when the service rejects', async () => {
    const publish = vi.fn(async () => {
      throw { code: 'service_validation_error', message: 'bad dates' }
    })
    const r = await sourceOf(publish).createEvent?.({
      calendarId: 'calendar.family',
      event: { title: 'x', startMs: 1, endMs: 2 },
    })
    expect(r).toMatchObject({
      ok: false,
      reason: 'source-failed',
      detail: 'service_validation_error: bad dates',
    })
  })

  it('has no update or delete: Home Assistant offers no service for them', () => {
    const source = sourceOf(vi.fn())
    expect(source.updateEvent).toBeUndefined()
    expect(source.deleteEvent).toBeUndefined()
  })
})

describe('createHaCalendarSource: a checked read and a stable event id (planning#1452)', () => {
  const state = (id: string) => ({
    entity_id: id,
    state: 'off',
    attributes: {},
    last_changed: '',
    last_updated: '',
    context: { id: 'x', parent_id: null, user_id: null },
  })

  function sourceOf(publish: PublishMock) {
    return createHaCalendarSource({
      brokers: {
        listManagers: () => [
          {
            brokerId: 'ha_001',
            manager: {
              statesAreLive: () => true,
              snapshotAllStates: () => ({ 'calendar.a': state('calendar.a') }),
              publish,
            },
          },
        ],
      },
      selectedCalendarIds: () =>
        new Map([
          ['calendar.a', 'cal_a'],
          ['calendar.gone', 'cal_gone'],
        ]),
      logger: quietLogger(),
    })
  }

  const DENTIST = { summary: 'Dentist', start: '2024-03-10T09:00:00Z', end: '2024-03-10T10:00:00Z' }
  const LUNCH = { summary: 'Lunch', start: '2024-03-09T12:00:00Z', end: '2024-03-09T13:00:00Z' }

  it('an event without a uid keeps its id when the window around it changes', async () => {
    const wide = vi.fn(async () => ({ response: { 'calendar.a': { events: [LUNCH, DENTIST] } } }))
    const narrow = vi.fn(async () => ({ response: { 'calendar.a': { events: [DENTIST] } } }))
    const inWide = await sourceOf(wide).listEvents({
      startMs: Date.parse('2024-03-01T00:00:00Z'),
      endMs: Date.parse('2024-03-31T00:00:00Z'),
    })
    const inNarrow = await sourceOf(narrow).listEvents({
      startMs: Date.parse('2024-03-10T00:00:00Z'),
      endMs: Date.parse('2024-03-11T00:00:00Z'),
    })
    const idOf = (events: readonly { title: string; id: string }[]): string | undefined =>
      events.find((e) => e.title === 'Dentist')?.id
    expect(idOf(inWide)).toBeDefined()
    expect(idOf(inNarrow)).toBe(idOf(inWide))
  })

  it('two identical uid-less events in one answer still get two ids', async () => {
    const publish = vi.fn(async () => ({
      response: { 'calendar.a': { events: [DENTIST, DENTIST] } },
    }))
    const events = await sourceOf(publish).listEvents({
      startMs: Date.parse('2024-03-01T00:00:00Z'),
      endMs: Date.parse('2024-03-31T00:00:00Z'),
    })
    expect(new Set(events.map((e) => e.id)).size).toBe(2)
  })

  it('a failed get_events names the calendar unread instead of answering "no events"', async () => {
    const publish = vi.fn(async () => {
      throw new Error('timeout')
    })
    const source = sourceOf(publish)
    const out = await source.listEventsChecked?.({
      startMs: 0,
      endMs: 1_000,
      calendarIds: ['calendar.a'],
    })
    expect(out).toEqual({
      events: [],
      unread: [{ calendarId: 'calendar.a', reason: 'unreachable' }],
    })
  })

  it('a calendar no connected Home Assistant lists is unread; a read one is not', async () => {
    const publish = vi.fn(async () => ({ response: { 'calendar.a': { events: [] } } }))
    const out = await sourceOf(publish).listEventsChecked?.({
      startMs: 0,
      endMs: 1_000,
      calendarIds: ['calendar.a', 'calendar.gone'],
    })
    expect(out).toEqual({
      events: [],
      unread: [{ calendarId: 'calendar.gone', reason: 'unreachable' }],
    })
  })
})

/**
 * A Home Assistant that is not connected has no states at all (the cache is purged on
 * disconnect). Its selected calendars must stay LISTED, as unreadable: a calendar missing from the
 * list of a source that answered is read downstream as "removed", and its planned reminders go.
 *
 * Disarm: drop the `statesAreLive()` branch of `listCalendars`; the first case answers `[]`.
 */
describe('createHaCalendarSource: a Home Assistant that is not connected (planning#1452)', () => {
  const state = (id: string) => ({
    entity_id: id,
    state: 'off',
    attributes: { friendly_name: 'Family' },
    last_changed: '',
    last_updated: '',
    context: { id: 'x', parent_id: null, user_id: null },
  })

  function sourceOf(live: boolean, publish: PublishMock = vi.fn(async () => null)) {
    return createHaCalendarSource({
      brokers: {
        listManagers: () => [
          {
            brokerId: 'ha_001',
            manager: {
              statesAreLive: () => live,
              // The cache of a disconnected connection is empty.
              snapshotAllStates: (): Readonly<Record<string, HaEntityState>> =>
                live ? { 'calendar.kept': state('calendar.kept') } : {},
              publish,
            },
          },
        ],
      },
      selectedCalendarIds: () =>
        new Map([
          ['calendar.kept', 'cal_kept'],
          ['calendar.removed', 'cal_removed'],
        ]),
      logger: quietLogger(),
    })
  }

  it('lists every selected calendar as unreadable instead of answering an empty list', async () => {
    const listed = await sourceOf(false).listCalendars()
    expect(listed.map((c) => [c.id, c.instanceId, c.readBlocked?.reason, c.writes])).toEqual([
      ['calendar.kept', 'cal_kept', 'unreachable', []],
      ['calendar.removed', 'cal_removed', 'unreachable', []],
    ])
    expect(listed.every((c) => c.source === 'ha' && c.name.length > 0)).toBe(true)
  })

  it('its checked read names every requested calendar unread and asks Home Assistant nothing', async () => {
    const publish: PublishMock = vi.fn(async () => null)
    const out = await sourceOf(false, publish).listEventsChecked?.({
      startMs: 0,
      endMs: 1_000,
      calendarIds: ['calendar.kept', 'calendar.removed'],
    })
    expect(out).toEqual({
      events: [],
      unread: [
        { calendarId: 'calendar.kept', reason: 'unreachable' },
        { calendarId: 'calendar.removed', reason: 'unreachable' },
      ],
    })
    expect(publish).not.toHaveBeenCalled()
  })

  it('states that are not live are not read, even when the snapshot still holds the entity', async () => {
    // Connected again, the states of the new connection not in yet: what the snapshot holds is
    // not what Home Assistant has, and a read from it would call its calendars complete.
    const publish = vi.fn(async () => ({
      response: { 'calendar.kept': { events: [] } },
    }))
    const source = createHaCalendarSource({
      brokers: {
        listManagers: () => [
          {
            brokerId: 'ha_001',
            manager: {
              statesAreLive: () => false,
              snapshotAllStates: () => ({ 'calendar.kept': state('calendar.kept') }),
              publish,
            },
          },
        ],
      },
      selectedCalendarIds: () => new Map([['calendar.kept', 'cal_kept']]),
      logger: quietLogger(),
    })
    const out = await source.listEventsChecked?.({
      startMs: 0,
      endMs: 1_000,
      calendarIds: ['calendar.kept'],
    })
    expect(out?.unread).toEqual([{ calendarId: 'calendar.kept', reason: 'unreachable' }])
    expect(publish).not.toHaveBeenCalled()
  })

  it('connected: an entity Home Assistant no longer has is NOT listed, the others are readable', async () => {
    const listed = await sourceOf(true).listCalendars()
    expect(listed.map((c) => [c.id, c.name, c.readBlocked])).toEqual([
      ['calendar.kept', 'Family', undefined],
    ])
  })
})
