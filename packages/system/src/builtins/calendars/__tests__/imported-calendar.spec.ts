import { createRecordsAccess, type ImportedCalendarRow } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import {
  createImportedCalendarSource,
  ImportedCalendars,
  type ImportedCalendarsLogger,
  importedCalendarRecordKinds,
  importedEventsKind,
  importedRowToEvent,
} from '../imported-calendar.js'

const DAY = 24 * 60 * 60 * 1000

async function setup(logger?: ImportedCalendarsLogger): Promise<ImportedCalendars> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'calendars',
    transport: world.transportFor('calendars'),
    secrets: null,
  })
  await records.declare(importedCalendarRecordKinds)
  return new ImportedCalendars(records, logger)
}

const WINDOW = { startMs: Date.UTC(2020, 0, 1), endMs: Date.UTC(2030, 0, 1) }

describe('importedRowToEvent', () => {
  it('turns a row without a time into an all-day UTC-midnight event of 24 h', () => {
    const ev = importedRowToEvent('cal', {
      uid: 'u1',
      date: '2026-12-07',
      title: 'Plastica',
    })
    expect(ev).toMatchObject({
      id: 'cal:u1',
      calendarId: 'cal',
      allDay: true,
      startMs: Date.UTC(2026, 11, 7),
      endMs: Date.UTC(2026, 11, 7) + DAY,
    })
  })

  it('reads a timed row in the local timezone; end defaults to +1h and never precedes the start', () => {
    const start = new Date(2026, 11, 7, 8, 30).getTime()
    const timed = importedRowToEvent('c', {
      uid: 'u',
      date: '2026-12-07',
      title: 't',
      time: '08:30',
    })
    expect(timed).toMatchObject({ startMs: start, endMs: start + 3_600_000 })
    expect(timed?.allDay).toBeUndefined()
    const ended = importedRowToEvent('c', {
      uid: 'u',
      date: '2026-12-07',
      title: 't',
      time: '08:30',
      endTime: '10:00',
    })
    expect(ended?.endMs).toBe(new Date(2026, 11, 7, 10, 0).getTime())
    const backwards = importedRowToEvent('c', {
      uid: 'u',
      date: '2026-12-07',
      title: 't',
      time: '08:30',
      endTime: '08:00',
    })
    expect(backwards?.endMs).toBe(start + 3_600_000)
  })

  it('refuses a date that does not exist', () => {
    expect(
      importedRowToEvent('c', {
        uid: 'u',
        date: '2026-02-31',
        title: 't',
      }),
    ).toBeNull()
  })
})

describe('ImportedCalendars', () => {
  const rows: ImportedCalendarRow[] = [
    { date: '2026-12-07', title: 'Plastica' },
    { date: '2027-03-01', title: 'Vetro', time: '07:00' },
  ]

  it('serves an imported calendar and its events through calendar-source, filtered by window', async () => {
    const cals = await setup()
    const { id } = await cals.instances.createInstance({ name: 'Rifiuti' })
    expect(await cals.replaceEvents(id, rows)).toEqual({
      imported: 2,
      rejected: 0,
    })
    const source = cals.source()
    expect(await source.listCalendars()).toEqual([
      {
        id,
        instanceId: id,
        name: 'Rifiuti',
        source: 'imported',
        enabled: true,
        writes: ['create', 'update', 'delete'],
      },
    ])
    const dec = await source.listEvents({
      startMs: Date.UTC(2026, 11, 1),
      endMs: Date.UTC(2026, 11, 31),
    })
    expect(dec.map((e) => e.title)).toEqual(['Plastica'])
    expect((await source.listEvents(WINDOW)).map((e) => e.title)).toEqual(['Plastica', 'Vetro'])
    expect(await source.listEvents({ ...WINDOW, calendarIds: ['other'] })).toEqual([])
  })

  it('replaces: a second import leaves exactly the new rows; bad dates are rejected', async () => {
    const cals = await setup()
    const { id } = await cals.instances.createInstance({ name: 'R' })
    await cals.replaceEvents(id, rows)
    const second = await cals.replaceEvents(id, [
      { date: '2026-05-05', title: 'Only' },
      { date: '2026-02-31', title: 'Bad' },
    ])
    expect(second).toEqual({ imported: 1, rejected: 1 })
    expect((await cals.source().listEvents(WINDOW)).map((e) => e.title)).toEqual(['Only'])
  })

  it('refuses to import into a calendar that does not exist', async () => {
    const cals = await setup()
    await expect(cals.replaceEvents('nope', rows)).rejects.toThrow(/not found/)
  })

  it('deleting the instance deletes its events', async () => {
    const cals = await setup()
    const { id } = await cals.instances.createInstance({ name: 'R' })
    await cals.replaceEvents(id, rows)
    expect(await cals.rowsOf(id)).toHaveLength(2)
    await cals.instances.deleteInstance({ id })
    expect(await cals.rowsOf(id)).toEqual([])
    expect(await cals.source().listCalendars()).toEqual([])
  })

  it('refuses an import over the record size with a readable error and keeps the previous rows', async () => {
    const cals = await setup()
    const { id } = await cals.instances.createInstance({ name: 'R' })
    await cals.replaceEvents(id, rows)
    const huge: ImportedCalendarRow[] = Array.from({ length: 1000 }, (_, i) => ({
      date: '2026-05-05',
      title: `t${i}`,
      description: 'd'.repeat(1000),
    }))
    await expect(cals.replaceEvents(id, huge)).rejects.toThrow(
      /too large to import: \d+ KB of events, the limit is 1024 KB\. Split the file/,
    )
    expect((await cals.rowsOf(id)).map(({ uid: _uid, ...row }) => row)).toEqual(rows)
  })

  it('logs the rejected rows with the instance id, the count and the first reasons', async () => {
    const lines: {
      message: string
      meta: Record<string, unknown> | undefined
    }[] = []
    const cals = await setup({
      info: (message, extra) => lines.push({ message, meta: extra?.meta }),
    })
    const { id } = await cals.instances.createInstance({ name: 'R' })
    await cals.replaceEvents(id, [
      { date: '2026-05-05', title: 'ok' },
      { date: '2026-02-31', title: 'Bad' },
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0]?.meta).toMatchObject({ instanceId: id, rejected: 1 })
    expect(JSON.stringify(lines[0]?.meta)).toContain('2026-02-31')
    lines.length = 0
    await cals.replaceEvents(id, [{ date: '2026-05-05', title: 'ok' }])
    expect(lines).toEqual([])
  })
})

describe('ImportedCalendars writes (planning#1393)', () => {
  const NOON = new Date(2026, 11, 7, 12, 0).getTime()
  const timed = {
    title: 'Dentist',
    startMs: NOON,
    endMs: NOON + 3_600_000,
    location: 'Via Roma 1',
  }

  async function calendar() {
    const cals = await setup()
    const { id } = await cals.instances.createInstance({ name: 'Family' })
    return { cals, id, source: cals.source() }
  }

  it('creates a timed event that listEvents then returns, with the id the answer carries', async () => {
    const { id, source } = await calendar()
    const r = await source.createEvent?.({ calendarId: id, event: timed })
    expect(r).toMatchObject({
      ok: true,
      event: { calendarId: id, title: 'Dentist', startMs: NOON },
    })
    const listed = await source.listEvents(WINDOW)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      title: 'Dentist',
      startMs: NOON,
      endMs: NOON + 3_600_000,
    })
    expect(listed[0]?.location).toBe('Via Roma 1')
    expect(r?.ok && r.event?.id).toBe(listed[0]?.id)
  })

  it('reads one event back, carrying nothing a copy would lose (planning#1501)', async () => {
    const { id, source } = await calendar()
    const made = await source.createEvent?.({ calendarId: id, event: timed })
    const eventId = made?.ok === true ? (made.event?.id ?? '') : ''
    expect(await source.getEvent?.({ calendarId: id, eventId })).toMatchObject({
      ok: true,
      event: { id: eventId, calendarId: id, title: 'Dentist', startMs: NOON },
      carries: [],
    })
    expect(await source.getEvent?.({ calendarId: id, eventId: 'nope' })).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
    expect(await source.getEvent?.({ calendarId: 'gone', eventId })).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
  })

  it('creates an all-day event as one UTC-midnight date', async () => {
    const { id, source } = await calendar()
    const start = Date.UTC(2026, 11, 8)
    await source.createEvent?.({
      calendarId: id,
      event: {
        title: 'Holiday',
        startMs: start,
        endMs: start + 86_400_000,
        allDay: true,
      },
    })
    expect(await source.listEvents(WINDOW)).toMatchObject([
      {
        title: 'Holiday',
        allDay: true,
        startMs: start,
        endMs: start + 86_400_000,
      },
    ])
  })

  it('updates in place and answers the new event; unknown event is not-found', async () => {
    const { id, source } = await calendar()
    const made = await source.createEvent?.({ calendarId: id, event: timed })
    const eventId = made?.ok === true ? (made.event?.id ?? '') : ''
    const r = await source.updateEvent?.({
      calendarId: id,
      eventId,
      event: { ...timed, title: 'Dentist (moved)' },
    })
    expect(r).toMatchObject({ ok: true, event: { title: 'Dentist (moved)' } })
    expect((await source.listEvents(WINDOW)).map((e) => e.title)).toEqual(['Dentist (moved)'])
    expect(
      await source.updateEvent?.({
        calendarId: id,
        eventId: `${id}:2026-12-07:99`,
        event: timed,
      }),
    ).toMatchObject({ ok: false, reason: 'not-found' })
  })

  it('deletes one event and leaves the others', async () => {
    const { id, source } = await calendar()
    const a = await source.createEvent?.({ calendarId: id, event: timed })
    await source.createEvent?.({
      calendarId: id,
      event: { ...timed, title: 'Second' },
    })
    const eventId = a?.ok === true ? (a.event?.id ?? '') : ''
    expect(await source.deleteEvent?.({ calendarId: id, eventId })).toEqual({
      ok: true,
    })
    expect((await source.listEvents(WINDOW)).map((e) => e.title)).toEqual(['Second'])
    expect(await source.deleteEvent?.({ calendarId: id, eventId })).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
  })

  it('refuses typed: unknown calendar, a timed event that crosses midnight, an empty title', async () => {
    const { id, source } = await calendar()
    expect(await source.createEvent?.({ calendarId: 'nope', event: timed })).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
    expect(
      await source.createEvent?.({
        calendarId: id,
        event: { ...timed, endMs: NOON + 2 * 86_400_000 },
      }),
    ).toMatchObject({ ok: false, reason: 'invalid' })
    expect(
      await source.createEvent?.({
        calendarId: id,
        event: { ...timed, title: '' },
      }),
    ).toMatchObject({ ok: false, reason: 'invalid' })
    expect(await source.listEvents(WINDOW)).toEqual([])
  })

  it('edits and deletes an IMPORTED row by the id its listing carried; a delete does not renumber the others', async () => {
    const { cals, id, source } = await calendar()
    await cals.replaceEvents(id, [
      { date: '2026-12-07', title: 'First' },
      { date: '2026-12-08', title: 'Second' },
      { date: '2026-12-09', title: 'Third' },
    ])
    const [first, second, third] = await source.listEvents(WINDOW)
    expect(await source.deleteEvent?.({ calendarId: id, eventId: first?.id ?? '' })).toEqual({
      ok: true,
    })
    // The id the listing gave for the third row (before the delete) is gone, but the survivors
    // keep ONE stable id from now on: update by the new listing never hits a neighbour.
    const after = await source.listEvents(WINDOW)
    expect(after.map((e) => e.title)).toEqual(['Second', 'Third'])
    const moved = await source.updateEvent?.({
      calendarId: id,
      eventId: after[0]?.id ?? '',
      event: {
        title: 'Second!',
        startMs: Date.UTC(2026, 11, 8),
        endMs: Date.UTC(2026, 11, 9),
        allDay: true,
      },
    })
    expect(moved).toMatchObject({ ok: true, event: { title: 'Second!' } })
    expect((await source.listEvents(WINDOW)).map((e) => e.title)).toEqual(['Second!', 'Third'])
    expect(second?.title).toBe('Second')
    expect(third?.title).toBe('Third')
  })

  it('mints the uid at import: ids are the same before and after the first edit', async () => {
    const { cals, id, source } = await calendar()
    await cals.replaceEvents(id, [
      { date: '2026-12-07', title: 'First' },
      { date: '2026-12-08', title: 'Second' },
    ])
    const before = (await source.listEvents(WINDOW)).map((e) => e.id)
    expect(before.every((eventId) => !/:\d{4}-\d{2}-\d{2}:\d+$/.test(eventId))).toBe(true)
    await source.createEvent?.({ calendarId: id, event: timed })
    const after = (await source.listEvents(WINDOW)).map((e) => e.id)
    expect(after.slice(0, 2)).toEqual(before)
  })

  it('a row stored without a uid is given one once on load and keeps it', async () => {
    const world = makeRecordsWorld()
    await world.provider.init()
    const records = createRecordsAccess({
      owner: 'calendars',
      transport: world.transportFor('calendars'),
      secrets: null,
    })
    await records.declare(importedCalendarRecordKinds)
    const cals = new ImportedCalendars(records)
    const { id } = await cals.instances.createInstance({ name: 'Old' })
    await records
      .kind(importedEventsKind)
      .put({ id, data: { instanceId: id, rows: [{ date: '2026-12-07', title: 'Legacy' }] } })
    const first = (await cals.source().listEvents(WINDOW)).map((e) => e.id)
    const second = (await cals.source().listEvents(WINDOW)).map((e) => e.id)
    expect(first).toHaveLength(1)
    expect(second).toEqual(first)
    expect((await cals.rowsOf(id))[0]?.uid).toBeDefined()
  })
})

describe('createImportedCalendarSource: a checked read (planning#1452)', () => {
  it('a calendar whose rows cannot be read is unread, as is one that does not exist', async () => {
    const source = createImportedCalendarSource({
      listCalendars: async () => [
        { id: 'cal_ok', name: 'Bins' },
        { id: 'cal_bad', name: 'Broken' },
      ],
      rowsOf: async (instanceId) => {
        if (instanceId === 'cal_bad') throw new Error('storage is busy')
        return [{ uid: 'u1', date: '2026-10-20', title: 'Paper' }]
      },
    })
    const out = await source.listEventsChecked?.({
      ...WINDOW,
      calendarIds: ['cal_ok', 'cal_bad', 'cal_none'],
    })
    expect(out?.events.map((e) => e.title)).toEqual(['Paper'])
    expect(out?.unread).toEqual([
      { calendarId: 'cal_bad', reason: 'unreachable' },
      { calendarId: 'cal_none', reason: 'unreachable' },
    ])
  })
})
