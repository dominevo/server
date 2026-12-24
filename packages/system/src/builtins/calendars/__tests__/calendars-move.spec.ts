/**
 * The aggregator's move (planning#1501): the source's own move when both calendars are of one
 * source that has it, else a copy into the target and then a delete in the source. Every refusal
 * comes BEFORE anything is written; the source is never touched after a create whose outcome is
 * not a clean success.
 *
 * Disarm: let the copy path delete after a failed or timed-out create and the "never deleted
 * from" rows fail; fall through to the copy after an own move that timed out and the "never
 * falls to the copy" row fails.
 */
import type {
  CalendarEvent,
  CalendarGetEventInput,
  CalendarGetEventResult,
  CalendarInfo,
  CalendarMoveLoss,
  CalendarSourceMoveInput,
  CalendarSourceMoveResult,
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

const cal = (id: string): CalendarInfo => ({
  id,
  name: id,
  source: 'imported',
  enabled: true,
  writes: ['create', 'update', 'delete'],
})

const EVENT: CalendarEvent = {
  id: 'e1',
  calendarId: 'c1',
  title: 'Dentist',
  startMs: 1_000,
  endMs: 2_000,
  description: 'second floor',
  location: 'Main street',
}

interface Fake {
  readonly provider: ICalendarSourceProvider
  readonly created: unknown[]
  readonly updated: unknown[]
  readonly deleted: unknown[]
  readonly got: CalendarGetEventInput[]
}

interface FakeOptions {
  readonly calendars?: readonly string[]
  readonly event?: CalendarEvent
  readonly carries?: readonly CalendarMoveLoss[]
  readonly get?: ICalendarSourceProvider['getEvent'] | null
  readonly move?: ICalendarSourceProvider['moveEvent']
  readonly create?: ICalendarSourceProvider['createEvent']
  readonly update?: ICalendarSourceProvider['updateEvent']
  readonly remove?: ICalendarSourceProvider['deleteEvent']
}

const NEVER = <T>(): Promise<T> => new Promise<T>(() => {})

function fake(options: FakeOptions = {}): Fake {
  const created: unknown[] = []
  const updated: unknown[] = []
  const deleted: unknown[] = []
  const got: CalendarGetEventInput[] = []
  const event = options.event ?? EVENT
  const ok = (e?: CalendarEvent): CalendarWriteResult =>
    e === undefined ? { ok: true } : { ok: true, event: e }
  const provider: ICalendarSourceProvider = {
    listCalendars: async () => (options.calendars ?? ['c1', 'c2']).map(cal),
    listEvents: async () => [],
    createEvent:
      options.create ??
      (async (input) => {
        created.push(input)
        return ok({ ...input.event, id: 'new1', calendarId: input.calendarId })
      }),
    updateEvent:
      options.update ??
      (async (input) => {
        updated.push(input)
        return ok()
      }),
    deleteEvent:
      options.remove ??
      (async (input) => {
        deleted.push(input)
        return ok()
      }),
    ...(options.get === null
      ? {}
      : {
          getEvent:
            options.get ??
            (async (input): Promise<CalendarGetEventResult> => {
              got.push(input)
              return { ok: true, event, carries: [...(options.carries ?? [])] }
            }),
        }),
    ...(options.move === undefined ? {} : { moveEvent: options.move }),
  }
  return { provider, created, updated, deleted, got }
}

function writer(sources: Readonly<Record<string, Fake>>, timeoutMs = 25, log = logger()) {
  return createCalendarsWriter({
    sources: () => Object.entries(sources).map(([id, f]) => ({ id, provider: f.provider })),
    logger: log,
    timeoutMs,
  })
}

const MOVE = { calendarId: 'a:c1', eventId: 'a:e1', targetCalendarId: 'a:c2' }
const CROSS = { calendarId: 'a:c1', eventId: 'a:e1', targetCalendarId: 'b:c1' }
const untouched = (...f: Fake[]): void => {
  for (const x of f) {
    expect(x.created).toEqual([])
    expect(x.deleted).toEqual([])
    expect(x.updated).toEqual([])
  }
}

describe('moveEvent: refusals before anything is written', () => {
  it('refuses the same calendar and reversed times as invalid', async () => {
    const a = fake()
    const w = writer({ a })
    expect(await w.moveEvent({ ...MOVE, targetCalendarId: 'a:c1' })).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
    expect(
      await w.moveEvent({ ...MOVE, event: { title: 'x', startMs: 5, endMs: 5 } }),
    ).toMatchObject({ ok: false, reason: 'invalid' })
    expect(a.got).toEqual([])
    untouched(a)
  })

  it('refuses an unknown source calendar and an unknown target', async () => {
    const a = fake()
    const w = writer({ a })
    expect(await w.moveEvent({ ...MOVE, calendarId: 'a:gone' })).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
    expect(await w.moveEvent({ ...MOVE, targetCalendarId: 'a:gone' })).toMatchObject({
      ok: false,
      reason: 'not-found',
    })
    untouched(a)
  })

  it('refuses a source that cannot read one event back', async () => {
    const a = fake({ get: null })
    expect(await writer({ a }).moveEvent(MOVE)).toMatchObject({ ok: false, reason: 'unsupported' })
    untouched(a)
  })

  it('passes the source refusal of the read, with no unknown outcome', async () => {
    const a = fake({ get: async () => ({ ok: false, reason: 'not-found' }) })
    expect(await writer({ a }).moveEvent(MOVE)).toEqual({ ok: false, reason: 'not-found' })
    untouched(a)
  })

  it('a read that times out is source-unavailable WITHOUT an unknown outcome (nothing was written)', async () => {
    const a = fake({ get: () => NEVER() })
    const result = await writer({ a }).moveEvent(MOVE)
    expect(result).toMatchObject({ ok: false, reason: 'source-unavailable' })
    expect('outcomeUnknown' in result).toBe(false)
    untouched(a)
  })

  it('an occurrence of a series is `recurring` without scope', async () => {
    const a = fake({ event: { ...EVENT, seriesId: 's1' } })
    expect(await writer({ a }).moveEvent(MOVE)).toMatchObject({ ok: false, reason: 'recurring' })
    untouched(a)
  })

  it('scope series with field changes is invalid', async () => {
    const a = fake({ event: { ...EVENT, seriesId: 's1' } })
    const result = await writer({ a }).moveEvent({
      ...MOVE,
      scope: 'series',
      event: { title: 'x', startMs: 1, endMs: 2 },
    })
    expect(result).toMatchObject({ ok: false, reason: 'invalid' })
    untouched(a)
  })

  it('a series cannot be copied: series-not-movable across sources, nothing written', async () => {
    const a = fake({ event: { ...EVENT, seriesId: 's1' } })
    const b = fake()
    const result = await writer({ a, b }).moveEvent({ ...CROSS, scope: 'series' })
    expect(result).toMatchObject({ ok: false, reason: 'series-not-movable' })
    untouched(a, b)
  })

  it('names what the target cannot keep, writes nothing, and asks again for a new loss', async () => {
    const a = fake({ carries: ['guests', 'reminders'] })
    const b = fake()
    const w = writer({ a, b })
    const first = await w.moveEvent(CROSS)
    expect(first).toMatchObject({ ok: false, reason: 'would-lose' })
    expect(first.ok === false && first.losses).toEqual(['guests', 'reminders'])
    const partial = await w.moveEvent({ ...CROSS, accept: ['guests'] })
    expect(partial.ok === false && partial.losses).toEqual(['reminders'])
    untouched(a, b)
    const done = await w.moveEvent({ ...CROSS, accept: ['guests', 'reminders'] })
    expect(done.ok).toBe(true)
    expect(b.created).toHaveLength(1)
  })
})

describe('moveEvent: visibility, availability and colour are asked like any other loss', () => {
  it('private, free and colour block a copy until accepted, and a genuine own move asks nothing', async () => {
    const a = fake({ carries: ['private', 'free', 'colour'] })
    const b = fake()
    const w = writer({ a, b })
    const first = await w.moveEvent(CROSS)
    expect(first.ok === false && first.losses).toEqual(['private', 'free', 'colour'])
    untouched(a, b)
    expect((await w.moveEvent({ ...CROSS, accept: ['private', 'free', 'colour'] })).ok).toBe(true)
    const own = fake({
      carries: ['private', 'free', 'colour'],
      move: async (): Promise<CalendarSourceMoveResult> => ({ ok: true }),
    })
    expect(
      (
        await writer({ own }).moveEvent({
          ...MOVE,
          calendarId: 'own:c1',
          eventId: 'own:e1',
          targetCalendarId: 'own:c2',
        })
      ).ok,
    ).toBe(true)
    untouched(own)
  })
})

describe('moveEvent: the copy path', () => {
  it('creates the draft in the target, then deletes in the source, stamping the answer', async () => {
    const a = fake()
    const b = fake()
    const result = await writer({ a, b }).moveEvent(CROSS)
    expect(b.created).toEqual([
      {
        calendarId: 'c1',
        event: {
          title: 'Dentist',
          startMs: 1_000,
          endMs: 2_000,
          description: 'second floor',
          location: 'Main street',
        },
      },
    ])
    expect(a.deleted).toEqual([{ calendarId: 'c1', eventId: 'e1' }])
    expect(result).toMatchObject({ ok: true, event: { id: 'b:new1', calendarId: 'b:c1' } })
    expect('leftInSource' in result).toBe(false)
  })

  it('treats scope series on a single event as a single event', async () => {
    const a = fake()
    const b = fake()
    const result = await writer({ a, b }).moveEvent({ ...CROSS, scope: 'series' })
    expect(result.ok).toBe(true)
    expect(b.created).toHaveLength(1)
  })

  it('uses the supplied fields instead of the stored ones', async () => {
    const a = fake()
    const b = fake()
    await writer({ a, b }).moveEvent({
      ...CROSS,
      event: { title: 'Moved', startMs: 10, endMs: 20 },
    })
    expect(b.created).toEqual([
      { calendarId: 'c1', event: { title: 'Moved', startMs: 10, endMs: 20 } },
    ])
  })

  it('a refused create leaves the source alone and sets no unknown outcome', async () => {
    const a = fake()
    const b = fake({ create: async () => ({ ok: false, reason: 'invalid', detail: 'too long' }) })
    const result = await writer({ a, b }).moveEvent(CROSS)
    expect(result).toEqual({ ok: false, reason: 'invalid', detail: 'too long' })
    expect(a.deleted).toEqual([])
  })

  it('a create that throws: source-failed, outcome unknown, the source is never deleted from', async () => {
    const a = fake()
    const b = fake({ create: async () => Promise.reject(new Error('socket reset')) })
    const result = await writer({ a, b }).moveEvent(CROSS)
    expect(result).toMatchObject({ ok: false, reason: 'source-failed', outcomeUnknown: true })
    expect(a.deleted).toEqual([])
  })

  it('a create that times out: source-unavailable, outcome unknown, the source is never deleted from', async () => {
    const a = fake()
    const b = fake({ create: () => NEVER() })
    const result = await writer({ a, b }).moveEvent(CROSS)
    expect(result).toMatchObject({ ok: false, reason: 'source-unavailable', outcomeUnknown: true })
    expect(a.deleted).toEqual([])
  })

  it('a delete the source refuses leaves the event in both, with the new event', async () => {
    const a = fake({ remove: async () => ({ ok: false, reason: 'read-only', detail: 'no' }) })
    const result = await writer({ a, b: fake() }).moveEvent(CROSS)
    expect(result).toMatchObject({
      ok: true,
      event: { id: 'b:new1' },
      leftInSource: { reason: 'read-only', detail: 'no' },
    })
    expect(result.ok && result.leftInSource && 'outcomeUnknown' in result.leftInSource).toBe(false)
  })

  it('a delete that throws or times out is left in source with an unknown outcome', async () => {
    const thrown = await writer({
      a: fake({ remove: async () => Promise.reject(new Error('boom')) }),
      b: fake(),
    }).moveEvent(CROSS)
    expect(thrown).toMatchObject({
      ok: true,
      event: { id: 'b:new1' },
      leftInSource: { reason: 'source-failed', outcomeUnknown: true },
    })
    const slow = await writer({ a: fake({ remove: () => NEVER() }), b: fake() }).moveEvent(CROSS)
    expect(slow).toMatchObject({
      ok: true,
      event: { id: 'b:new1' },
      leftInSource: { reason: 'source-unavailable', outcomeUnknown: true },
    })
  })

  it('a delete that finds nothing counts as deleted', async () => {
    const a = fake({ remove: async () => ({ ok: false, reason: 'not-found' }) })
    const result = await writer({ a, b: fake() }).moveEvent(CROSS)
    expect(result.ok).toBe(true)
    expect(result.ok && result.leftInSource).toBeUndefined()
  })
})

describe('moveEvent: the source own move', () => {
  const movedEvent: CalendarEvent = { ...EVENT, calendarId: 'c2' }

  it('moves a series by the series id and stamps the answer', async () => {
    const moved: CalendarSourceMoveInput[] = []
    const a = fake({
      event: { ...EVENT, seriesId: 's1' },
      move: async (input): Promise<CalendarSourceMoveResult> => {
        moved.push(input)
        return { ok: true, event: { ...movedEvent, id: 's1', seriesId: 's1' } }
      },
    })
    const result = await writer({ a }).moveEvent({ ...MOVE, scope: 'series' })
    expect(moved).toEqual([{ calendarId: 'c1', eventId: 's1', targetCalendarId: 'c2' }])
    expect(result).toMatchObject({
      ok: true,
      event: { id: 'a:s1', calendarId: 'a:c2', seriesId: 'a:s1' },
    })
    untouched(a)
  })

  it('moves first, then applies the field changes to the moved event', async () => {
    const order: string[] = []
    const a = fake({
      move: async () => {
        order.push('move')
        return { ok: true, event: movedEvent }
      },
      update: async (input) => {
        order.push(`update ${input.calendarId}/${input.eventId}`)
        return { ok: true }
      },
    })
    const result = await writer({ a }).moveEvent({
      ...MOVE,
      event: { title: 'Renamed', startMs: 10, endMs: 20 },
    })
    expect(order).toEqual(['move', 'update c2/e1'])
    expect(result).toMatchObject({ ok: true, event: { id: 'a:e1', calendarId: 'a:c2' } })
  })

  it('a failed change after the move is changesNotSaved, with the moved event', async () => {
    const a = fake({
      move: async () => ({ ok: true, event: movedEvent }),
      update: async () => ({ ok: false, reason: 'invalid', detail: 'no' }),
    })
    const result = await writer({ a }).moveEvent({
      ...MOVE,
      event: { title: 'x', startMs: 10, endMs: 20 },
    })
    expect(result).toMatchObject({
      ok: true,
      event: { id: 'a:e1', calendarId: 'a:c2' },
      changesNotSaved: { reason: 'invalid', detail: 'no' },
    })
    expect(result.ok && result.changesNotSaved && 'outcomeUnknown' in result.changesNotSaved).toBe(
      false,
    )
  })

  it('a change that times out or throws carries an unknown outcome', async () => {
    const draft = { title: 'x', startMs: 10, endMs: 20 }
    const slow = await writer({
      a: fake({ move: async () => ({ ok: true, event: movedEvent }), update: () => NEVER() }),
    }).moveEvent({ ...MOVE, event: draft })
    expect(slow).toMatchObject({
      ok: true,
      event: { id: 'a:e1' },
      changesNotSaved: { reason: 'source-unavailable', outcomeUnknown: true },
    })
    const thrown = await writer({
      a: fake({
        move: async () => ({ ok: true, event: movedEvent }),
        update: async () => Promise.reject(new Error('x')),
      }),
    }).moveEvent({ ...MOVE, event: draft })
    expect(thrown).toMatchObject({
      ok: true,
      changesNotSaved: { reason: 'source-failed', outcomeUnknown: true },
    })
  })

  it('an own move that times out or throws never falls to the copy', async () => {
    const slow = fake({ move: () => NEVER<CalendarSourceMoveResult>() })
    expect(await writer({ a: slow }).moveEvent(MOVE)).toMatchObject({
      ok: false,
      reason: 'source-unavailable',
      outcomeUnknown: true,
    })
    const thrown = fake({ move: async () => Promise.reject(new Error('x')) })
    expect(await writer({ a: thrown }).moveEvent(MOVE)).toMatchObject({
      ok: false,
      reason: 'source-failed',
      outcomeUnknown: true,
    })
    untouched(slow, thrown)
  })

  it('a typed refusal of the own move is the answer: no copy, no unknown outcome', async () => {
    const a = fake({
      move: async () => ({ ok: false, reason: 'not-organizer', detail: 'owned by someone else' }),
    })
    expect(await writer({ a }).moveEvent(MOVE)).toEqual({
      ok: false,
      reason: 'not-organizer',
      detail: 'owned by someone else',
    })
    untouched(a)
  })

  it('an own move that answers no event and has no changes still names the event, in the target', async () => {
    const a = fake({ move: async (): Promise<CalendarSourceMoveResult> => ({ ok: true }) })
    const result = await writer({ a }).moveEvent(MOVE)
    expect(result).toMatchObject({
      ok: true,
      event: { id: 'a:e1', calendarId: 'a:c2', title: 'Dentist' },
    })
  })

  it('an own move that answers unsupported falls to the copy', async () => {
    const a = fake({ move: async () => ({ ok: false, reason: 'unsupported' }) })
    const result = await writer({ a }).moveEvent(MOVE)
    expect(result).toMatchObject({ ok: true, event: { id: 'a:new1', calendarId: 'a:c2' } })
    expect(a.deleted).toEqual([{ calendarId: 'c1', eventId: 'e1' }])
  })

  it('a series whose own move is unsupported is series-not-movable', async () => {
    const a = fake({
      event: { ...EVENT, seriesId: 's1' },
      move: async () => ({ ok: false, reason: 'unsupported' }),
    })
    const result = await writer({ a }).moveEvent({ ...MOVE, scope: 'series' })
    expect(result).toMatchObject({ ok: false, reason: 'series-not-movable' })
    untouched(a)
  })
})

describe('moveEvent: what its log lines say (planning#1452)', () => {
  it('no line names a calendar: refused, refused by the source, unknown outcome, left behind', async () => {
    const log = logger()
    const refusing = fake({
      create: async () => ({ ok: false, reason: 'invalid', detail: 'too long' }),
    })
    const throwing = fake({
      create: async () => {
        throw new Error("calendar 'b:c1' is locked")
      },
    })
    const keeping = fake({
      remove: async () => ({ ok: false, reason: 'read-only', detail: 'kept' }),
    })
    await writer({ a: fake() }, 25, log).moveEvent({ ...MOVE, targetCalendarId: 'a:c1' })
    await writer({ a: fake() }, 25, log).moveEvent({ ...MOVE, calendarId: 'a:gone' })
    await writer({ a: fake(), b: refusing }, 25, log).moveEvent(CROSS)
    await writer({ a: fake(), b: throwing }, 25, log).moveEvent(CROSS)
    await writer({ a: keeping, b: fake() }, 25, log).moveEvent(CROSS)
    const calls = [log.info, log.warn, log.error].flatMap((fn) => vi.mocked(fn).mock.calls)
    expect(calls.map(([message]) => message)).toEqual(
      expect.arrayContaining([
        'calendar write refused',
        'calendar write refused by the source',
        'calendar move: the outcome of a write is unknown',
      ]),
    )
    expect(calls.some(([message]) => /^calendar move: (?!the outcome)/.test(message))).toBe(true)
    const lines = JSON.stringify(calls)
    for (const id of ['a:c1', 'a:c2', 'b:c1', 'a:gone', 'calendarId']) {
      expect(lines).not.toContain(id)
    }
  })
})
