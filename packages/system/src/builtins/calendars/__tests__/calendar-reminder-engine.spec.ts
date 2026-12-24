/**
 * The calendar reminder engine (planning#1452): what is planned, what a failed read may do
 * (nothing), what is handed over and when it is dropped.
 */
import {
  createRecordsAccess,
  type CalendarEvent,
  type CalendarListEventsCheckedResult,
  type ICalendarSourceProvider,
  type IScopedLogger,
  type MyCalendarNotifications,
  type NotificationRaiseInput,
  type NotificationRaiseResult,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { CalendarNotifyStore } from '../calendar-notify-store.js'
import { CalendarReminderEngine } from '../calendar-reminder-engine.js'
import { CalendarReminderExceptions } from '../calendar-reminder-exceptions.js'
import { CalendarReminderLedger } from '../calendar-reminder-ledger.js'
import { allDayDueMs, reminderKey } from '../calendar-reminder-plan.js'
import { calendarsRecordKinds, type CalendarReminderLedgerBody } from '../record-kinds.js'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
/** Mon 2026-06-01 08:00 UTC. */
const T0 = Date.UTC(2026, 5, 1, 8, 0)
const CAL = 'src:work'

interface TestLogger extends IScopedLogger {
  readonly lines: string[]
}

function testLogger(): TestLogger {
  const lines: string[] = []
  const log =
    (level: string) =>
    (message: string, extra?: unknown): void => {
      lines.push(`${level} ${message} ${JSON.stringify(extra ?? {})}`)
    }
  const logger: TestLogger = {
    lines,
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    debug: log('debug'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function rule(patch: Partial<MyCalendarNotifications> = {}): MyCalendarNotifications {
  return {
    remindersEnabled: true,
    followed: { [CAL]: { enabled: true, reminders: [{ minutesBefore: 30 }] } },
    allDayTime: { daysBefore: 1, minuteOfDay: 19 * 60 },
    mute: null,
    destinationIds: [],
    ...patch,
  }
}

function timed(id: string, startMs: number, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, calendarId: 'work', title: 'Dentist', startMs, endMs: startMs + HOUR, ...extra }
}

interface World {
  readonly engine: CalendarReminderEngine
  readonly rules: CalendarNotifyStore
  readonly ledger: CalendarReminderLedger
  readonly exceptions: CalendarReminderExceptions
  readonly logger: TestLogger
  readonly raised: NotificationRaiseInput[]
  readonly cancelledKeys: string[]
  /** What the source answers; `'down'` makes it throw, `'gone'` no longer lists the calendar. */
  source: readonly CalendarEvent[] | 'down' | 'gone'
  now: number
  answer: (input: NotificationRaiseInput) => readonly NotificationRaiseResult[]
  failRules: boolean
  readonly rowOf: (
    userId: string,
    eventId: string,
    startMs: number,
    minutes?: number,
  ) => Promise<CalendarReminderLedgerBody | null>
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
  const rules = CalendarNotifyStore.of(records)
  const ledger = CalendarReminderLedger.of(records)
  const exceptions = CalendarReminderExceptions.of(records)
  const logger = testLogger()
  const raised: NotificationRaiseInput[] = []
  const cancelledKeys: string[] = []
  const provider: ICalendarSourceProvider = {
    listCalendars: async () => {
      if (w.source === 'down') throw new Error('source is down')
      return w.source === 'gone'
        ? []
        : [{ id: 'work', name: 'Work', source: 'addon', enabled: true, writes: [] }]
    },
    listEvents: async () => [],
    listEventsChecked: async (input): Promise<CalendarListEventsCheckedResult> => {
      if (w.source === 'down') throw new Error('source is down')
      if (w.source === 'gone') {
        return { events: [], unread: [{ calendarId: 'work', reason: 'unreachable' }] }
      }
      return {
        events: w.source.filter((e) => e.endMs > input.startMs && e.startMs < input.endMs),
        unread: [],
      }
    },
  }
  const w: World = {
    rules,
    ledger,
    exceptions,
    logger,
    raised,
    cancelledKeys,
    source: [],
    now: T0,
    failRules: false,
    answer: (input) =>
      input.recipients.map((_, recipient) => ({
        recipient,
        status: 'queued' as const,
        deliveryId: `d${String(raised.length)}`,
      })),
    rowOf: (userId, eventId, startMs, minutes) =>
      ledger.get(reminderKey(userId, CAL, `src:${eventId}`, startMs, minutes)),
    engine: new CalendarReminderEngine({
      rules: {
        load: async (userId) => {
          if (w.failRules) throw new Error('settings store is busy')
          return rules.load(userId)
        },
        listAll: async () => {
          if (w.failRules) throw new Error('settings store is busy')
          return rules.listAll()
        },
      },
      ledger,
      choices: (ids) => exceptions.forCalendars(ids),
      read: { sources: () => [{ id: 'src', provider }], timeoutMs: 1_000, logger },
      send: {
        raise: async (input) => {
          raised.push(input)
          return { results: [...w.answer(input)] }
        },
        cancel: async (input) => {
          cancelledKeys.push(...input.occurrenceKeys)
          return {
            results: input.occurrenceKeys.map((occurrenceKey) => ({
              occurrenceKey,
              status: 'cancelled' as const,
              rows: 1,
            })),
          }
        },
      },
      logger,
      now: () => w.now,
      timeZone: () => 'Europe/Rome',
    }),
  }
  return w
}

describe('what is planned', () => {
  it('a person who follows the calendar gets their default; one who follows nothing gets nothing', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.rules.save('bob', rule({ followed: {} }), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({
      state: 'planned',
      dueMs: T0 + 90 * MIN,
      title: 'Dentist',
    })
    expect(await w.rowOf('bob', 'e1', T0 + 2 * HOUR, 30)).toBeNull()
    expect(await w.rowOf('carl', 'e1', T0 + 2 * HOUR, 30)).toBeNull()
  })

  it('two people who follow the same calendar each get their own reminder', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.rules.save('bob', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised.map((r) => r.recipients)).toEqual(
      expect.arrayContaining([
        [{ kind: 'user', userId: 'ann' }],
        [{ kind: 'user', userId: 'bob' }],
      ]),
    )
    expect(new Set(w.raised.map((r) => r.occurrenceKey)).size).toBe(2)
  })

  it("the event's own reminders win over the default; an empty list is nobody", async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [
      timed('own', T0 + 2 * HOUR, { reminders: [{ minutesBefore: 10 }] }),
      timed('nobody', T0 + 3 * HOUR, { reminders: [] }),
    ]
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'own', T0 + 2 * HOUR, 10)).toMatchObject({ state: 'planned' })
    expect(await w.rowOf('ann', 'own', T0 + 2 * HOUR, 30)).toBeNull()
    expect(await w.rowOf('ann', 'nobody', T0 + 3 * HOUR, 30)).toBeNull()
  })

  it('a choice the hub keeps for the event is part of the plan', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.exceptions.replace(CAL, 'src:e1', { reminders: [{ minutesBefore: 5 }] }, T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 5)).toMatchObject({ state: 'planned' })
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toBeNull()
  })

  it("an all-day event has one reminder at the person's time, even with `reminders: []`, unless switched off", async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    const day = Date.UTC(2026, 5, 3)
    const allDay = { allDay: true, endMs: day + DAY }
    w.source = [
      timed('bins', day, { ...allDay, reminders: [] }),
      timed('quiet', day, { ...allDay, allDayReminder: false }),
    ]
    await w.engine.sync('far')
    // 2 June, 19:00 in Rome (UTC+2).
    expect(await w.rowOf('ann', 'bins', day)).toMatchObject({
      state: 'planned',
      dueMs: Date.UTC(2026, 5, 2, 17, 0),
    })
    expect(await w.rowOf('ann', 'quiet', day)).toBeNull()
  })

  it('the all-day reminder is at 19:00 on the wall clock on both sides of a clock change', () => {
    const time = { daysBefore: 1, minuteOfDay: 19 * 60 }
    // The clocks go forward on Sun 29 March 2026.
    expect(allDayDueMs(Date.UTC(2026, 2, 29), time, 'Europe/Rome')).toBe(
      Date.UTC(2026, 2, 28, 18, 0),
    )
    expect(allDayDueMs(Date.UTC(2026, 2, 30), time, 'Europe/Rome')).toBe(
      Date.UTC(2026, 2, 29, 17, 0),
    )
  })
})

describe('a read that failed changes nothing', () => {
  it('a source that does not answer leaves the reminder planned, and it fires from its own copy', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR, { location: 'Via Roma' })]
    await w.engine.sync('far')
    w.source = 'down'
    await w.engine.sync('far')
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({
      state: 'planned',
      absentReads: 0,
    })
    w.now = T0 + 90 * MIN
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
    expect(w.raised[0]).toMatchObject({
      title: 'Dentist',
      recipients: [{ kind: 'user', userId: 'ann' }],
      open: { app: 'calendar', target: 'event:src:e1' },
      notAfter: T0 + 105 * MIN,
    })
    expect(w.raised[0]?.body).toContain('Via Roma')
  })

  it('one complete read without the event is not enough; the second cancels', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    w.source = []
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({
      state: 'planned',
      absentReads: 1,
    })
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({
      state: 'cancelled',
      reason: 'event-gone',
    })
    expect(w.logger.lines.some((l) => l.includes('calendar reminder cancelled'))).toBe(true)
  })

  it('an event seen again between two misses is not cancelled', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    const there = [timed('e1', T0 + 2 * HOUR)]
    w.source = there
    await w.engine.sync('far')
    w.source = []
    await w.engine.sync('far')
    w.source = there
    await w.engine.sync('far')
    w.source = []
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({ state: 'planned' })
  })

  it('a calendar its source no longer lists is gone after two reads', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    w.source = 'gone'
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({ state: 'planned' })
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({ state: 'cancelled' })
  })

  it('rules that cannot be read end the pass; nothing is cancelled', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    w.failRules = true
    w.source = []
    await w.engine.sync('far')
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({
      state: 'planned',
      absentReads: 0,
    })
    expect(w.logger.lines.some((l) => l.includes('the stored plan stands'))).toBe(true)
  })

  it("a rule that cannot be read at send time still sends, to the person's own devices", async () => {
    const w = await world()
    await w.rules.save('ann', rule({ destinationIds: ['tv'] }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    w.failRules = true
    await w.engine.fire()
    expect(w.raised.map((r) => r.recipients)).toEqual([[{ kind: 'user', userId: 'ann' }]])
  })
})

describe('what changes the plan', () => {
  it('an event moved by an hour: the old reminder is cancelled, the new one planned', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    w.source = [timed('e1', T0 + 3 * HOUR)]
    await w.engine.sync('far')
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({ state: 'cancelled' })
    expect(await w.rowOf('ann', 'e1', T0 + 3 * HOUR, 30)).toMatchObject({ state: 'planned' })
  })

  it('an event written through the hub needs one complete read, not two', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    w.source = []
    w.engine.requestSync({ calendarId: CAL, eventId: 'src:e1' })
    w.engine.stop()
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({ state: 'cancelled' })
  })

  it('a person who stops following is cancelled at once, whatever the source says; following again plans it again', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    await w.rules.save('ann', rule({ followed: {} }), T0)
    w.source = 'down'
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({
      state: 'cancelled',
      reason: 'not-followed',
    })
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({ state: 'planned' })
  })

  it('a reminder already handed over is called back when its event goes, and is not sent twice', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised[0]).toMatchObject({ notBefore: T0 + MIN })
    w.source = []
    await w.engine.sync('far')
    await w.engine.sync('far')
    expect(w.cancelledKeys).toEqual([w.raised[0]?.occurrenceKey])
    // Its key is spent: the event coming back does not raise it a second time.
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
  })

  it('moving the all-day time after the reminder went does not notify again', async () => {
    const w = await world()
    await w.rules.save('ann', rule({ allDayTime: { daysBefore: 0, minuteOfDay: 10 * 60 } }), T0)
    const day = Date.UTC(2026, 5, 1)
    w.source = [timed('bins', day, { allDay: true, endMs: day + DAY })]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
    // An hour later the person moves their time to the evening.
    w.now = T0 + HOUR
    await w.rules.save('ann', rule({ allDayTime: { daysBefore: 0, minuteOfDay: 20 * 60 } }), w.now)
    await w.engine.sync('far')
    w.now = Date.UTC(2026, 5, 1, 18, 0)
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
  })
})

describe('handing over', () => {
  it('after a stop: ten minutes late is still sent, once; twenty minutes late is dropped and logged', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('soon', T0 + 40 * MIN), timed('later', T0 + 50 * MIN)]
    await w.engine.sync('far')
    // The hub was off until 20 minutes after the first reminder was due.
    w.now = T0 + 30 * MIN
    await w.engine.fire()
    await w.engine.fire()
    expect(w.raised.map((r) => r.open)).toEqual([{ app: 'calendar', target: 'event:src:later' }])
    expect(w.raised[0]).not.toHaveProperty('notBefore')
    expect(await w.rowOf('ann', 'soon', T0 + 40 * MIN, 30)).toMatchObject({
      state: 'dropped-late',
    })
    expect(w.logger.lines.filter((l) => l.includes('calendar reminder dropped'))).toHaveLength(1)
  })

  it('a crash between the hand-over and the note of it: the second hand-over is a duplicate', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    // The first run handed it over and died before writing `raised`; the row is still planned.
    w.answer = (input) =>
      input.recipients.map((_, recipient) => ({
        recipient,
        status: 'duplicate' as const,
        deliveryId: 'd0',
      }))
    await w.engine.fire()
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'raised' })
  })

  it('the clock going back does not hand a reminder over twice', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    w.now = T0 - HOUR
    await w.engine.sync('far')
    await w.engine.fire()
    w.now = T0
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
  })

  it('a hand-over that was not stored, or was rate limited, is tried again under the same key', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    const queued = w.answer
    w.answer = () => [{ recipient: 0, status: 'failed', error: 'storage busy' }]
    await w.engine.fire()
    w.answer = () => [
      { recipient: 0, status: 'refused', reason: 'rate-limited', retryAfterMs: 60_000 },
    ]
    await w.engine.fire()
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'planned' })
    w.answer = queued
    await w.engine.fire()
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'raised' })
    expect(w.raised).toHaveLength(3)
    expect(new Set(w.raised.map((r) => r.occurrenceKey)).size).toBe(1)
  })

  it("goes to the chosen destinations; when none can be used, to the person's own devices, and says so", async () => {
    const w = await world()
    await w.rules.save('ann', rule({ destinationIds: ['tv', 'old'] }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    w.answer = (input) =>
      input.recipients.map((r, recipient) =>
        r.kind === 'target'
          ? { recipient, status: 'refused' as const, reason: 'unknown-target' as const }
          : { recipient, status: 'queued' as const, deliveryId: 'd1' },
      )
    await w.engine.fire()
    expect(w.raised.map((r) => r.recipients)).toEqual([
      [
        { kind: 'target', targetId: 'tv' },
        { kind: 'target', targetId: 'old' },
      ],
      [{ kind: 'user', userId: 'ann' }],
    ])
    expect(w.logger.lines.some((l) => l.includes('none of the chosen destinations'))).toBe(true)
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'raised' })
  })

  it.each([
    ['muted', { mute: { untilMs: null } }],
    ['reminders-off', { remindersEnabled: false }],
    ['not-followed', { followed: {} }],
  ] as const)('a rule changed after planning: %s is not sent, and the reason is kept', async (reason, patch) => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.rules.save('ann', rule(patch), T0)
    await w.engine.fire()
    expect(w.raised).toEqual([])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'skipped',
      reason,
    })
    expect(w.logger.lines.some((l) => l.includes('calendar reminder not sent'))).toBe(true)
  })

  it('a mute that ended does not silence the reminder', async () => {
    const w = await world()
    await w.rules.save('ann', rule({ mute: { untilMs: T0 - MIN } }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
  })

  it('no log line carries the title, the place or the calendar', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 40 * MIN, { location: 'Via Roma' })]
    await w.engine.sync('far')
    w.source = []
    await w.engine.sync('far')
    await w.engine.sync('far')
    w.source = [timed('e2', T0 + 40 * MIN, { location: 'Via Roma' })]
    await w.engine.sync('far')
    w.now = T0 + DAY
    await w.engine.fire()
    const all = w.logger.lines.join('\n')
    expect(all).toContain('calendar reminder dropped')
    expect(all).not.toContain('Dentist')
    expect(all).not.toContain('Via Roma')
    expect(all).not.toContain(CAL)
  })
})
