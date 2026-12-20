/**
 * The aggregator's write path (planning#1393): each call goes to the calendar's OWNING source,
 * a refusal is a typed answer, and nothing is written on the hub.
 *
 * Disarm: skip the `writable` check in `createCalendarsWriter` and the read-only rows fail; route
 * to the first source instead of the stamp's owner and the routing row fails.
 */
import type {
  CalendarCreateEventInput,
  CalendarDeleteEventInput,
  CalendarEventDraft,
  CalendarInfo,
  CalendarUpdateEventInput,
  CalendarWriteResult,
  ICalendarSourceProvider,
  IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { createCalendarsWriter } from '../calendars-write.js'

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

const DRAFT: CalendarEventDraft = {
  title: 'Dentist',
  startMs: 1_000,
  endMs: 2_000,
}
const OK: CalendarWriteResult = { ok: true }

interface FakeSource {
  readonly provider: ICalendarSourceProvider
  readonly created: CalendarCreateEventInput[]
  readonly updated: CalendarUpdateEventInput[]
  readonly deleted: CalendarDeleteEventInput[]
}

function source(
  calendars: readonly CalendarInfo[],
  overrides: Partial<ICalendarSourceProvider> = {},
): FakeSource {
  const created: CalendarCreateEventInput[] = []
  const updated: CalendarUpdateEventInput[] = []
  const deleted: CalendarDeleteEventInput[] = []
  const provider: ICalendarSourceProvider = {
    listCalendars: async () => calendars,
    listEvents: async () => [],
    createEvent: async (input) => {
      created.push(input)
      return OK
    },
    updateEvent: async (input) => {
      updated.push(input)
      return OK
    },
    deleteEvent: async (input) => {
      deleted.push(input)
      return OK
    },
    ...overrides,
  }
  return { provider, created, updated, deleted }
}

const cal = (id: string, writable: boolean): CalendarInfo => ({
  id,
  name: id,
  source: 'imported',
  enabled: true,
  writable,
})

function writerOf(entries: Readonly<Record<string, ICalendarSourceProvider>>, timeoutMs = 200) {
  return createCalendarsWriter({
    sources: () => Object.entries(entries).map(([id, provider]) => ({ id, provider })),
    logger: logger(),
    timeoutMs,
  })
}

describe('calendars write routing', () => {
  it('routes create / update / delete to the owning source with the stamp stripped', async () => {
    const a = source([cal('c1', true)])
    const b = source([cal('c2', true)])
    const w = writerOf({ alpha: a.provider, beta: b.provider })
    expect(await w.createEvent({ calendarId: 'beta:c2', event: DRAFT })).toEqual(OK)
    expect(
      await w.updateEvent({
        calendarId: 'beta:c2',
        eventId: 'beta:e9',
        event: DRAFT,
      }),
    ).toEqual(OK)
    expect(await w.deleteEvent({ calendarId: 'beta:c2', eventId: 'beta:e9' })).toEqual(OK)
    expect(b.created).toEqual([{ calendarId: 'c2', event: DRAFT }])
    expect(b.updated).toEqual([{ calendarId: 'c2', eventId: 'e9', event: DRAFT }])
    expect(b.deleted).toEqual([{ calendarId: 'c2', eventId: 'e9' }])
    expect(a.created).toHaveLength(0)
  })

  it('stamps the ids of the event a source answers with', async () => {
    const s = source([cal('c1', true)], {
      createEvent: async () => ({
        ok: true,
        event: {
          id: 'e1',
          calendarId: 'c1',
          title: 'Dentist',
          startMs: 1_000,
          endMs: 2_000,
        },
      }),
    })
    const r = await writerOf({ alpha: s.provider }).createEvent({
      calendarId: 'alpha:c1',
      event: DRAFT,
    })
    expect(r).toMatchObject({
      ok: true,
      event: { id: 'alpha:e1', calendarId: 'alpha:c1' },
    })
  })
})

describe('calendars write refusals are typed answers', () => {
  it('read-only: a calendar the source lists writable:false is refused and the source is not called', async () => {
    const s = source([cal('waste', false)])
    const r = await writerOf({ alpha: s.provider }).createEvent({
      calendarId: 'alpha:waste',
      event: DRAFT,
    })
    expect(r).toMatchObject({ ok: false, reason: 'read-only' })
    expect(s.created).toHaveLength(0)
    const u = await writerOf({ alpha: s.provider }).deleteEvent({
      calendarId: 'alpha:waste',
      eventId: 'alpha:x',
    })
    expect(u).toMatchObject({ ok: false, reason: 'read-only' })
    expect(s.deleted).toHaveLength(0)
  })

  it('not-found: an unknown source, an unknown calendar, an unstamped id', async () => {
    const s = source([cal('c1', true)])
    const w = writerOf({ alpha: s.provider })
    for (const calendarId of ['nobody:c1', 'alpha:missing', 'c1']) {
      expect(await w.createEvent({ calendarId, event: DRAFT })).toMatchObject({
        ok: false,
        reason: 'not-found',
      })
    }
    expect(s.created).toHaveLength(0)
  })

  it('unsupported: a writable calendar whose source implements no such method', async () => {
    const s = source([cal('c1', true)], { updateEvent: undefined })
    const r = await writerOf({ alpha: s.provider }).updateEvent({
      calendarId: 'alpha:c1',
      eventId: 'alpha:e',
      event: DRAFT,
    })
    expect(r).toMatchObject({ ok: false, reason: 'unsupported' })
  })

  it('invalid: reversed or empty time range is refused before any source is called', async () => {
    const s = source([cal('c1', true)])
    const r = await writerOf({ alpha: s.provider }).createEvent({
      calendarId: 'alpha:c1',
      event: { ...DRAFT, startMs: 5_000, endMs: 5_000 },
    })
    expect(r).toMatchObject({ ok: false, reason: 'invalid' })
    expect(s.created).toHaveLength(0)
  })

  it('source-failed: a throwing source becomes a refusal carrying its message', async () => {
    const s = source([cal('c1', true)], {
      createEvent: async () => {
        throw new Error('HA said no')
      },
    })
    const r = await writerOf({ alpha: s.provider }).createEvent({
      calendarId: 'alpha:c1',
      event: DRAFT,
    })
    expect(r).toMatchObject({
      ok: false,
      reason: 'source-failed',
      detail: 'HA said no',
    })
  })

  it('source-unavailable: a source that never answers is cut at the timeout', async () => {
    const s = source([cal('c1', true)], {
      listCalendars: () => new Promise(() => undefined),
    })
    const r = await writerOf({ alpha: s.provider }, 20).createEvent({
      calendarId: 'alpha:c1',
      event: DRAFT,
    })
    expect(r).toMatchObject({ ok: false, reason: 'source-unavailable' })
  })

  it('passes a source-declared refusal through untouched', async () => {
    const s = source([cal('c1', true)], {
      updateEvent: async () => ({
        ok: false,
        reason: 'unsupported',
        detail: 'no update service',
      }),
    })
    const r = await writerOf({ alpha: s.provider }).updateEvent({
      calendarId: 'alpha:c1',
      eventId: 'alpha:e',
      event: DRAFT,
    })
    expect(r).toEqual({
      ok: false,
      reason: 'unsupported',
      detail: 'no update service',
    })
  })
})
