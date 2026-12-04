import { createRecordsAccess, type ImportedCalendarRow } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import {
  ImportedCalendars,
  type ImportedCalendarsLogger,
  importedCalendarRecordKinds,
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
    const ev = importedRowToEvent('cal', 3, { date: '2026-12-07', title: 'Plastica' })
    expect(ev).toMatchObject({
      id: 'cal:2026-12-07:3',
      calendarId: 'cal',
      allDay: true,
      startMs: Date.UTC(2026, 11, 7),
      endMs: Date.UTC(2026, 11, 7) + DAY,
    })
  })

  it('reads a timed row in the local timezone; end defaults to +1h and never precedes the start', () => {
    const start = new Date(2026, 11, 7, 8, 30).getTime()
    const timed = importedRowToEvent('c', 0, { date: '2026-12-07', title: 't', time: '08:30' })
    expect(timed).toMatchObject({ startMs: start, endMs: start + 3_600_000 })
    expect(timed?.allDay).toBeUndefined()
    const ended = importedRowToEvent('c', 0, {
      date: '2026-12-07',
      title: 't',
      time: '08:30',
      endTime: '10:00',
    })
    expect(ended?.endMs).toBe(new Date(2026, 11, 7, 10, 0).getTime())
    const backwards = importedRowToEvent('c', 0, {
      date: '2026-12-07',
      title: 't',
      time: '08:30',
      endTime: '08:00',
    })
    expect(backwards?.endMs).toBe(start + 3_600_000)
  })

  it('refuses a date that does not exist', () => {
    expect(importedRowToEvent('c', 0, { date: '2026-02-31', title: 't' })).toBeNull()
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
    expect(await cals.replaceEvents(id, rows)).toEqual({ imported: 2, rejected: 0 })
    const source = cals.source()
    expect(await source.listCalendars()).toEqual([
      { id, instanceId: id, name: 'Rifiuti', source: 'imported', enabled: true },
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
    expect(await cals.rowsOf(id)).toEqual(rows)
  })

  it('logs the rejected rows with the instance id, the count and the first reasons', async () => {
    const lines: { message: string; meta: Record<string, unknown> | undefined }[] = []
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
