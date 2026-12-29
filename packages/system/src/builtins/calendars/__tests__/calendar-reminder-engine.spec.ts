/**
 * The calendar reminder engine (planning#1452): what is planned, what a failed read may do
 * (nothing), what is handed over and when it is dropped.
 */
import {
  createRecordsAccess,
  judgeNotificationBlocks,
  type CalendarEvent,
  type CalendarListEventsCheckedResult,
  type CalendarPerson,
  type ICalendarSourceProvider,
  type IScopedLogger,
  type MyCalendarNotifications,
  type NotificationRaiseInput,
  type NotificationRaiseResult,
  type NotificationTargetRef,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { targetsHub, type TargetsHub } from '../../shared/__tests__/targets-hub.js'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { CalendarNotifyStore } from '../calendar-notify-store.js'
import { CalendarReminderEngine, reminderNotification } from '../calendar-reminder-engine.js'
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
    destinationIds: ['tv'],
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
  /**
   * What the source answers; `'down'` makes it throw, `'gone'` no longer lists the calendar,
   * `'offline'` still lists it and cannot read it (what a source that is not connected reports).
   */
  source: readonly CalendarEvent[] | 'down' | 'gone' | 'offline'
  /** The notification targets as they are now. */
  readonly hub: TargetsHub
  failTargets: boolean
  /** Awaited inside every read of the targets. */
  duringTargets: () => Promise<void>
  people: readonly CalendarPerson[]
  failPeople: boolean
  /** Awaited inside every read of the source's events, and inside every hand-over. */
  duringRead: () => Promise<void>
  duringRaise: () => Promise<void>
  /** Awaited after every read of the list of stored reminder choices. */
  afterChoicesRead: () => Promise<void>
  /** The send door does not answer a cancel. */
  failCancel: boolean
  /** The window end of every read of the source's events, and how often it was asked its list. */
  readonly reads: number[]
  listCalls: number
  /** How often the stored reminder choices were read. */
  readonly choiceReads: () => number
  /** Leaves a row that is not a rule where that person's rule was. */
  readonly corruptRule: (userId: string) => Promise<void>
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
  const transport = recordsWorld.transportFor('calendars')
  let choiceReads = 0
  const records = createRecordsAccess({
    owner: 'calendars',
    transport: {
      ...transport,
      query: (input) => {
        if (input.kind !== 'reminder-exceptions') return transport.query(input)
        choiceReads += 1
        return transport.query(input).then(async (page) => {
          await w.afterChoicesRead()
          return page
        })
      },
    },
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
      w.listCalls += 1
      if (w.source === 'down') throw new Error('source is down')
      if (w.source === 'gone') return []
      return [
        {
          id: 'work',
          name: 'Work',
          source: 'addon',
          enabled: true,
          writes: [],
          ...(w.source === 'offline'
            ? { readBlocked: { reason: 'unreachable' as const, detail: 'not connected' } }
            : {}),
        },
      ]
    },
    listEvents: async () => [],
    listEventsChecked: async (input): Promise<CalendarListEventsCheckedResult> => {
      w.reads.push(input.endMs)
      await w.duringRead()
      if (w.source === 'down') throw new Error('source is down')
      if (w.source === 'gone' || w.source === 'offline') {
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
    hub: targetsHub([
      { id: 'tv', name: 'TV', kind: 'app', addonId: 'x', enabled: true },
      { id: 'old', name: 'Old', kind: 'app', addonId: 'x', enabled: true },
    ]),
    failTargets: false,
    duringTargets: async () => {},
    people: [
      { id: 'ann', isAdmin: false, access: 'allowed' },
      { id: 'bob', isAdmin: false, access: 'allowed' },
    ],
    failPeople: false,
    duringRead: async () => {},
    duringRaise: async () => {},
    afterChoicesRead: async () => {},
    failCancel: false,
    reads: [],
    listCalls: 0,
    choiceReads: () => choiceReads,
    corruptRule: async (userId) => {
      await transport.put({
        kind: 'notify-user',
        record: { id: userId, data: { ownerUserId: userId, followed: 'not a rule' } },
      })
    },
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
      colorsOf: async () => () => '#112233',
      rules: {
        read: async (userId) => {
          if (w.failRules) throw new Error('settings store is busy')
          return rules.read(userId)
        },
        listAll: async () => {
          if (w.failRules) throw new Error('settings store is busy')
          return rules.listAll()
        },
      },
      ledger,
      choices: (ids) => exceptions.forCalendars(ids),
      reviewChoices: (nowMs, look) => exceptions.review(nowMs, look),
      targets: async () => {
        await w.duringTargets()
        if (w.failTargets) throw new Error('targets are down')
        return w.hub.read()
      },
      people: async () => {
        if (w.failPeople) throw new Error('users are down')
        return w.people
      },
      read: { sources: () => [{ id: 'src', provider }], timeoutMs: 1_000, logger },
      send: {
        raise: async (input) => {
          raised.push(input)
          await w.duringRaise()
          return { results: [...w.answer(input)] }
        },
        cancel: async (input) => {
          if (w.failCancel) throw new Error('the send door did not answer')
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
    w.hub.targets = [
      { id: 'anns', name: 'Ann', kind: 'app', addonId: 'x', enabled: true, ownerUserId: 'ann' },
      { id: 'bobs', name: 'Bob', kind: 'app', addonId: 'x', enabled: true, ownerUserId: 'bob' },
    ]
    await w.rules.save('ann', rule({ destinationIds: ['anns'] }), T0)
    await w.rules.save('bob', rule({ destinationIds: ['bobs'] }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised.map((r) => r.recipients)).toEqual(
      expect.arrayContaining([
        [{ kind: 'target', targetId: 'anns' }],
        [{ kind: 'target', targetId: 'bobs' }],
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
      recipients: [{ kind: 'target', targetId: 'tv' }],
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

  it('a reminder is kept in front only when its person chose so (planning#1636)', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.rules.change('bob', undefined, () => rule(), T0, { keepInFrontMin: 5 })
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised.map((r) => r.keepInFront)).toEqual([undefined, { minutes: 5 }])
  })

  it('a rule that cannot be read at send time sends nothing and settles nothing; the next pass sends it', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    w.failRules = true
    await w.engine.fire()
    expect(w.raised).toEqual([])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'planned' })
    expect(
      w.logger.lines.some((l) => l.startsWith('warn') && l.includes('rule not readable')),
    ).toBe(true)
    w.failRules = false
    await w.engine.fire()
    expect(w.raised.map((r) => r.recipients)).toEqual([[{ kind: 'target', targetId: 'tv' }]])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'raised' })
  })

  it('a rule that stays unreadable does not keep its reminder for ever: it is dropped once late', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    w.failRules = true
    await w.engine.fire()
    w.now = T0 + 17 * MIN
    await w.engine.fire()
    expect(w.raised).toEqual([])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'dropped-late',
      reason: 'due-passed',
    })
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

  it.each([
    'unknown-target',
    'target-disabled',
  ] as const)('every chosen destination refused at the send door as %s: nobody else is tried, and the row says why', async (refusal) => {
    const w = await world()
    await w.rules.save('ann', rule({ destinationIds: ['tv', 'old'] }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    w.answer = (input) =>
      input.recipients.map((r, recipient) =>
        r.kind === 'target'
          ? { recipient, status: 'refused' as const, reason: refusal }
          : { recipient, status: 'queued' as const, deliveryId: 'd1' },
      )
    await w.engine.fire()
    await w.engine.fire()
    expect(w.raised.map((r) => r.recipients)).toEqual([
      [
        { kind: 'target', targetId: 'tv' },
        { kind: 'target', targetId: 'old' },
      ],
    ])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'skipped',
      reason: 'destinations-gone',
    })
    expect(
      w.logger.lines.some((l) => l.startsWith('warn') && l.includes('"destinations-gone"')),
    ).toBe(true)
  })

  const CHANGED: readonly (readonly [string, Partial<MyCalendarNotifications>])[] = [
    ['muted', { mute: { untilMs: null } }],
    ['reminders-off', { remindersEnabled: false }],
    ['not-followed', { followed: {} }],
    ['no-destination', { destinationIds: [] }],
  ]
  it.each(
    CHANGED,
  )('a rule changed after planning: %s is not sent, and the reason is kept', async (reason, patch) => {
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

/** A door the test opens: what waits on it stays inside the pass until then. */
function door(): { readonly wait: () => Promise<void>; readonly open: () => void } {
  let open: () => void = () => {}
  const closed = new Promise<void>((resolve) => {
    open = resolve
  })
  return { wait: () => closed, open }
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  expect(condition()).toBe(true)
}

describe('a source that is not connected (planning#1452 review)', () => {
  it('a calendar still listed and not readable keeps its reminders, however many reads', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    w.source = 'offline'
    for (let i = 0; i < 4; i += 1) await w.engine.sync('near')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({
      state: 'planned',
      absentReads: 0,
    })
  })

  it('the sources are asked for their list only when a calendar could not be read', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    await w.engine.sync('near')
    expect(w.listCalls).toBe(0)
    w.source = 'gone'
    await w.engine.sync('near')
    expect(w.listCalls).toBe(1)
  })
})

describe('one pass at a time', () => {
  it('a hand-over that is still running is not started again', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    const gate = door()
    w.duringRaise = gate.wait
    const first = w.engine.fire()
    await until(() => w.raised.length === 1)
    await w.engine.fire()
    gate.open()
    await first
    expect(w.raised).toHaveLength(1)
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'raised' })
  })

  it('plan passes asked for while one runs become ONE more pass, over the whole horizon', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    const gate = door()
    w.duringRead = gate.wait
    const first = w.engine.sync('near')
    await until(() => w.reads.length === 1)
    const second = w.engine.sync('near')
    const third = w.engine.sync('near')
    // Nothing else started while the first pass is inside its read.
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(w.reads).toHaveLength(1)
    gate.open()
    await Promise.all([first, second, third])
    expect(w.reads).toEqual([T0 + 3 * HOUR, T0 + 29 * DAY])
  })
})

describe('a rule that cannot be read', () => {
  it("leaves that person's plan as it is, while the others' follows the calendar", async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.rules.save('bob', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('far')
    await w.corruptRule('ann')
    w.source = []
    await w.engine.sync('far')
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({
      state: 'planned',
      absentReads: 0,
    })
    expect(await w.rowOf('bob', 'e1', T0 + 2 * HOUR, 30)).toMatchObject({ state: 'cancelled' })
    expect(w.logger.lines.some((l) => l.includes('rules that cannot be read'))).toBe(true)
  })
})

describe('a plan pass that lands inside a hand-over', () => {
  it('a reminder cancelled while the send door was answering stays cancelled and is called back', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    const gate = door()
    w.duringRaise = gate.wait
    const handOver = w.engine.fire()
    await until(() => w.raised.length === 1)
    // The event is deleted meanwhile: two complete reads without it cancel the planned row.
    w.source = []
    await w.engine.sync('far')
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'cancelled' })
    expect(w.cancelledKeys).toEqual([])
    gate.open()
    await handOver
    // Called back for certain: the row keeps the reason it was cancelled for.
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'cancelled',
      reason: 'event-gone',
    })
    expect(w.cancelledKeys).toEqual([w.raised[0]?.occurrenceKey])
  })

  /** Ann switches reminders off while her reminder is at the send door, then on again. */
  async function switchedOffDuringHandOver(w: World): Promise<void> {
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    const gate = door()
    w.duringRaise = gate.wait
    const handOver = w.engine.fire()
    await until(() => w.raised.length === 1)
    await w.rules.save('ann', rule({ remindersEnabled: false }), T0)
    await w.engine.sync('far')
    w.duringRaise = async () => {}
    gate.open()
    await handOver
  }

  it('switched off during the hand-over and called back: switched on again, it is planned and sent', async () => {
    const w = await world()
    await switchedOffDuringHandOver(w)
    expect(w.cancelledKeys).toEqual([w.raised[0]?.occurrenceKey])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'cancelled',
      reason: 'reminders-off',
    })
    await w.rules.save('ann', rule(), T0)
    await w.engine.sync('far')
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'planned' })
    await w.engine.fire()
    expect(w.raised).toHaveLength(2)
  })

  it('switched off during the hand-over and NOT called back: it is never planned again', async () => {
    const w = await world()
    w.failCancel = true
    await switchedOffDuringHandOver(w)
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'cancelled',
      reason: 'cancelled-after-raise',
    })
    w.failCancel = false
    await w.rules.save('ann', rule(), T0)
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'cancelled' })
  })

  it('a reminder cancelled while an earlier one was being handed over is not sent', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.rules.save('bob', rule({ destinationIds: ['old'] }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    const gate = door()
    w.duringRaise = gate.wait
    // Both rows were listed as due; the first is at the send door.
    const handOver = w.engine.fire()
    await until(() => w.raised.length === 1)
    const second = w.raised[0]?.recipients.some((r) => r.kind === 'target' && r.targetId === 'tv')
      ? 'bob'
      : 'ann'
    await w.rules.save(second, rule({ remindersEnabled: false }), T0)
    await w.engine.sync('far')
    expect(await w.rowOf(second, 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'cancelled' })
    w.duringRaise = async () => {}
    gate.open()
    await handOver
    expect(w.raised).toHaveLength(1)
    expect(await w.rowOf(second, 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'cancelled' })
  })
})

describe('a hand-over that lands inside a plan pass', () => {
  it('the reminder handed over meanwhile is called back at the send door, not just struck out', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    w.source = []
    await w.engine.sync('far')
    // The second read without the event: the pass has listed the row as planned and is reading.
    const gate = door()
    w.duringRead = gate.wait
    const pass = w.engine.sync('far')
    await until(() => w.reads.length === 3)
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
    gate.open()
    await pass
    expect(w.cancelledKeys).toEqual([w.raised[0]?.occurrenceKey])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'cancelled',
      reason: 'cancelled-after-raise',
    })
  })

  it('a reminder handed over while the event was being re-read is not planned a second time', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    // The same event with a new title: the pass is about to rewrite the planned copy.
    w.source = [timed('e1', T0 + 31 * MIN, { title: 'Dentist, room 2' })]
    const gate = door()
    w.duringRead = gate.wait
    const pass = w.engine.sync('far')
    await until(() => w.reads.length === 2)
    await w.engine.fire()
    gate.open()
    await pass
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'raised' })
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
  })
})

describe('the quiet time is judged for the moment the reminder is for', () => {
  it('a reminder due after the quiet time ended is sent, though it is handed over before', async () => {
    const w = await world()
    // Due at T0 + 1 min, handed over at T0; quiet until T0 + 30 s.
    await w.rules.save('ann', rule({ mute: { untilMs: T0 + 30_000 } }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
    expect(w.raised[0]?.notBefore).toBe(T0 + MIN)
  })

  it('a reminder due inside the quiet time is not sent', async () => {
    const w = await world()
    await w.rules.save('ann', rule({ mute: { untilMs: T0 + 2 * MIN } }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised).toEqual([])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'skipped',
      reason: 'muted',
    })
  })
})

describe('a person who may not see the calendars any more', () => {
  async function due(): Promise<World> {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    return w
  }
  const row = (w: World) => w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)

  it.each<[string, readonly CalendarPerson[], string]>([
    ['deleted', [], 'owner-gone'],
    ['disabled', [{ id: 'ann', isAdmin: false, access: 'disabled' }], 'owner-disabled'],
    [
      'without the feature',
      [{ id: 'ann', isAdmin: false, access: 'not-allowed' }],
      'calendars-not-allowed',
    ],
  ])('%s: nothing is sent, said once, and the rule stays', async (_what, people, reason) => {
    const w = await due()
    w.people = people
    await w.engine.fire()
    await w.engine.fire()
    expect(w.raised).toEqual([])
    expect(await row(w)).toMatchObject({ state: 'skipped', reason })
    expect(w.logger.lines.filter((l) => l.includes('calendar reminder not sent'))).toHaveLength(1)
    expect((await w.rules.listAll()).rules).toHaveLength(1)
  })

  it('an access that cannot be read keeps the reminder owed, and it goes when it can', async () => {
    const w = await due()
    w.failPeople = true
    await w.engine.fire()
    w.failPeople = false
    const readable = w.people
    w.people = [{ id: 'ann', isAdmin: false, access: 'unknown' }]
    await w.engine.fire()
    expect(w.raised).toEqual([])
    expect(await row(w)).toMatchObject({ state: 'planned' })
    w.people = readable
    await w.engine.fire()
    expect(w.raised).toHaveLength(1)
  })
})

describe('the chosen destinations are checked again when the reminder leaves', () => {
  const TARGETS: readonly NotificationTargetRef[] = [
    { id: 'shared', name: 'Shared', kind: 'app', addonId: 'x', enabled: true },
    { id: 'mine', name: 'Mine', kind: 'app', addonId: 'x', enabled: true, ownerUserId: 'ann' },
    { id: 'bobs', name: 'Bob', kind: 'app', addonId: 'x', enabled: true, ownerUserId: 'bob' },
    { id: 'off', name: 'Off', kind: 'app', addonId: 'x', enabled: false, ownerUserId: 'ann' },
  ]
  const CHOSEN = ['shared', 'mine', 'bobs', 'off', 'deleted']

  async function fired(change: (w: World) => void): Promise<World> {
    const w = await world()
    w.hub.targets = TARGETS
    await w.rules.save('ann', rule({ destinationIds: CHOSEN }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    change(w)
    await w.engine.fire()
    return w
  }

  const targetIds = (w: World): (string | null)[][] =>
    w.raised.map((r) => r.recipients.map((x) => (x.kind === 'target' ? x.targetId : null)))

  it("another person's target, a disabled one and a deleted one are left out, each with a log line", async () => {
    const w = await fired(() => {})
    expect(targetIds(w)).toEqual([['shared', 'mine']])
    for (const [targetId, reason] of [
      ['bobs', 'not-allowed'],
      ['off', 'switched-off'],
      ['deleted', 'deleted'],
    ]) {
      expect(
        w.logger.lines.some(
          (l) =>
            l.includes('a chosen destination is not used') &&
            l.includes(`"targetId":"${targetId}"`) &&
            l.includes(`"reason":"${reason}"`),
        ),
      ).toBe(true)
    }
  })

  it("an administrator keeps another person's target", async () => {
    const w = await fired((world) => {
      world.people = [{ id: 'ann', isAdmin: true, access: 'allowed' }]
    })
    expect(targetIds(w)).toEqual([['shared', 'mine', 'bobs']])
  })

  it('a target missing from a read that was not complete is not called deleted: it stays owed', async () => {
    const w = await fired((world) => {
      world.hub.silent = ['y']
    })
    expect(targetIds(w)).toEqual([['shared', 'mine']])
    expect(w.logger.lines.join()).toMatch(/stays planned.*"targetId":"deleted","reason":"not-seen"/)
    expect(w.logger.lines.join()).not.toContain('"reason":"deleted"')
  })

  it('targets that cannot be read drop nothing: the reminder waits, and goes when they can', async () => {
    const w = await fired((world) => {
      world.failTargets = true
    })
    expect(targetIds(w)).toEqual([])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({ state: 'planned' })
    w.failTargets = false
    await w.engine.fire()
    expect(targetIds(w)).toEqual([['shared', 'mine']])
  })

  it("a former administrator's destination is not sent to while its addon starts", async () => {
    // Stopped for our read, running for the send door, which queues for whoever is named.
    const w = await fired((world) => {
      world.hub.stopped = ['x']
    })
    expect(targetIds(w)).toEqual([])
    w.hub.stopped = []
    await w.engine.fire()
    expect(targetIds(w)).toEqual([['shared', 'mine']])
  })

  it('an administrator demoted while the pass runs is not one when the reminder leaves', async () => {
    const w = await fired((world) => {
      world.people = [{ id: 'ann', isAdmin: true, access: 'allowed' }]
      world.duringTargets = async () => {
        world.people = [{ id: 'ann', isAdmin: false, access: 'allowed' }]
      }
    })
    expect(targetIds(w)).toEqual([['shared', 'mine']])
  })

  it('with none left nothing is sent, and the row says why', async () => {
    const w = await world()
    w.hub.targets = TARGETS
    await w.rules.save('ann', rule({ destinationIds: ['bobs', 'deleted'] }), T0)
    w.source = [timed('e1', T0 + 31 * MIN)]
    await w.engine.sync('far')
    await w.engine.fire()
    expect(w.raised).toEqual([])
    expect(await w.rowOf('ann', 'e1', T0 + 31 * MIN, 30)).toMatchObject({
      state: 'skipped',
      reason: 'destinations-gone',
    })
    expect(
      w.logger.lines.some((l) => l.startsWith('warn') && l.includes('"destinations-gone"')),
    ).toBe(true)
  })
})

describe('a destination whose addon is installed and not running', () => {
  const EVENT = T0 + 31 * MIN
  const TV: NotificationTargetRef = {
    id: 'tv',
    name: 'TV',
    kind: 'app',
    addonId: 'x',
    enabled: true,
  }
  const CHAT: NotificationTargetRef = { ...TV, id: 'chat', name: 'Chat', addonId: 'chats' }

  /** The send door knows no target of an addon that is not running. */
  async function due(destinationIds: string[]): Promise<World> {
    const w = await world()
    w.hub.targets = [TV, CHAT]
    w.hub.stopped = ['chats']
    w.answer = (input) =>
      input.recipients.map((to, recipient) =>
        to.kind === 'target' && to.targetId === 'chat' && w.hub.stopped.includes('chats')
          ? { recipient, status: 'refused' as const, reason: 'unknown-target' as const }
          : { recipient, status: 'queued' as const, deliveryId: 'd' },
      )
    await w.rules.save('ann', rule({ destinationIds }), T0)
    w.source = [timed('e1', EVENT)]
    await w.engine.sync('far')
    await w.engine.fire()
    return w
  }

  const row = (w: World) => w.rowOf('ann', 'e1', EVENT, 30)
  const sentTo = (w: World): string[] =>
    w.raised.flatMap((r) => r.recipients.flatMap((x) => (x.kind === 'target' ? [x.targetId] : [])))

  it('keeps the reminder planned, and gets it once the addon runs', async () => {
    const w = await due(['chat'])
    expect(await row(w)).toMatchObject({ state: 'planned' })
    expect(w.logger.lines.join()).toMatch(/stays planned.*chats: the addon is not running/)
    w.hub.stopped = []
    await w.engine.fire()
    await w.engine.fire()
    expect(sentTo(w).at(-1)).toBe('chat')
    expect(await row(w)).toMatchObject({ state: 'raised' })
  })

  it('the other destinations get it at once and never again', async () => {
    const w = await due(['tv', 'chat'])
    expect(await row(w)).toMatchObject({ state: 'planned', handedTo: ['tv'] })
    await w.engine.sync('far')
    await w.engine.fire()
    w.hub.stopped = []
    await w.engine.fire()
    await w.engine.fire()
    expect(sentTo(w).filter((id) => id === 'tv')).toEqual(['tv'])
    expect(sentTo(w).at(-1)).toBe('chat')
    expect(await row(w)).toMatchObject({ state: 'raised' })
  })

  it('is given up fifteen minutes late, and the log says who missed it and why', async () => {
    const w = await due(['tv', 'chat'])
    w.now = EVENT - 30 * MIN + 16 * MIN
    await w.engine.fire()
    expect(await row(w)).toMatchObject({ state: 'raised', reason: 'due-passed' })
    expect(w.logger.lines.filter((l) => l.includes('"missed":[{"targetId":"chat"'))).toEqual([
      expect.stringContaining('the addon is not running'),
    ])
    expect(sentTo(w).filter((id) => id === 'tv')).toEqual(['tv'])
  })

  const linesOf = (w: World, what: string): string[] =>
    w.logger.lines.filter((line) => line.includes(what))

  it('is logged when it becomes owed, when the reason changes and when it is settled, not at every try', async () => {
    const w = await due(['tv', 'chat', 'nowhere'])
    for (let i = 0; i < 5; i += 1) await w.engine.fire()
    expect(linesOf(w, 'stays planned')).toHaveLength(1)
    w.hub.stopped = []
    w.hub.silent = ['chats']
    for (let i = 0; i < 3; i += 1) await w.engine.fire()
    expect(linesOf(w, 'stays planned')).toHaveLength(2)
    w.hub.silent = []
    await w.engine.fire()
    expect(linesOf(w, 'it was owed to')).toEqual([expect.stringContaining('["chat"]')])
    expect(linesOf(w, 'stays planned')).toHaveLength(2)
  })

  it('one that is switched off beside it is said once, and keeps its own reason to the end', async () => {
    const beside = await world()
    beside.hub.targets = [{ ...TV, enabled: false }, CHAT]
    beside.hub.stopped = ['chats']
    await beside.rules.save('ann', rule({ destinationIds: ['tv', 'chat'] }), T0)
    beside.source = [timed('e1', EVENT)]
    await beside.engine.sync('far')
    for (let i = 0; i < 4; i += 1) await beside.engine.fire()
    expect(linesOf(beside, 'is not used')).toEqual([
      expect.stringMatching(/"targetId":"tv","reason":"switched-off"/),
    ])
    beside.now = EVENT - 14 * MIN
    await beside.engine.fire()
    const [line] = linesOf(beside, '"missed"')
    expect(line).toContain('{"targetId":"tv","reason":"switched-off"}')
    expect(line).toContain('{"targetId":"chat","reason":"not-seen"')
  })

  it('an event that goes meanwhile calls back what was handed over', async () => {
    const w = await due(['tv', 'chat'])
    w.source = []
    await w.engine.sync('far')
    await w.engine.sync('far')
    expect(w.cancelledKeys).toHaveLength(1)
    expect(await row(w)).toMatchObject({ state: 'cancelled', reason: 'cancelled-after-raise' })
  })

  it('a mute meanwhile stops the rest and forgets nothing of what went', async () => {
    const w = await due(['tv', 'chat'])
    await w.rules.save('ann', rule({ destinationIds: ['tv', 'chat'], mute: { untilMs: null } }), T0)
    await w.engine.fire()
    expect(await row(w)).toMatchObject({ state: 'raised', reason: 'muted' })
  })
})

describe('the reminder choices of ended events', () => {
  const ENDED = T0 - 8 * DAY

  it('one read of the choices serves every followed calendar', async () => {
    const w = await world()
    await w.rules.save(
      'ann',
      rule({
        followed: {
          [CAL]: { enabled: true, reminders: [{ minutesBefore: 30 }] },
          'src:home': { enabled: true, reminders: [] },
          'src:kids': { enabled: true, reminders: [] },
        },
      }),
      T0,
    )
    w.source = [timed('e1', T0 + 2 * HOUR)]
    await w.engine.sync('near')
    expect(w.choiceReads()).toBe(1)
  })

  it('the far pass forgets the choice of a single event a week after it ended; the near pass does not', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.exceptions.replace(CAL, 'src:gone', { reminders: [] }, ENDED, { endMs: ENDED })
    await w.exceptions.replace(CAL, 'src:recent', { reminders: [] }, T0, { endMs: T0 - 6 * DAY })
    await w.engine.sync('near')
    expect([...(await w.exceptions.forCalendars([CAL])).keys()]).toHaveLength(2)
    await w.engine.sync('far')
    const left = await w.exceptions.forCalendars([CAL])
    expect(left.size).toBe(1)
    expect(await w.exceptions.get(CAL, 'src:recent')).toEqual({ reminders: [] })
  })

  it('the choice of a series, or of an event the hub cannot tell from one, is never forgotten', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.exceptions.replace(CAL, 'src:series', { reminders: [] }, ENDED)
    await w.engine.sync('far')
    expect(await w.exceptions.get(CAL, 'src:series')).toEqual({ reminders: [] })
  })

  it('an event still read keeps its choice: it became a series after the choice was saved', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.exceptions.replace(CAL, 'src:weekly', { reminders: [] }, ENDED, { endMs: ENDED })
    w.source = [timed('occ-9', T0 + 2 * HOUR, { seriesId: 'weekly' })]
    await w.engine.sync('far')
    expect(await w.exceptions.get(CAL, 'src:weekly')).toEqual({ reminders: [] })
  })

  it('a calendar nobody reads any more keeps the choice of an event that is still ahead', async () => {
    const w = await world()
    // Ann follows another calendar: the pass runs, and never reads the one the choice is for.
    await w.rules.save(
      'ann',
      rule({ followed: { 'src:home': { enabled: true, reminders: [{ minutesBefore: 30 }] } } }),
      T0,
    )
    // The end the hub last knew is long past; the event itself was moved three days ahead.
    await w.exceptions.replace(CAL, 'src:e1', { reminders: [] }, ENDED, { endMs: ENDED })
    await w.engine.sync('far')
    expect(await w.exceptions.get(CAL, 'src:e1')).toEqual({ reminders: [] })
  })

  it('reminders switched off keep every choice', async () => {
    const w = await world()
    await w.rules.save('ann', rule({ remindersEnabled: false }), T0)
    await w.rules.save(
      'bob',
      rule({ followed: { 'src:home': { enabled: true, reminders: [{ minutesBefore: 30 }] } } }),
      T0,
    )
    await w.exceptions.replace(CAL, 'src:e1', { reminders: [] }, ENDED, { endMs: ENDED })
    await w.engine.sync('far')
    expect(await w.exceptions.get(CAL, 'src:e1')).toEqual({ reminders: [] })
  })

  it('an event moved at its source is judged on the date it has now', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.exceptions.replace(CAL, 'src:e1', { reminders: [] }, ENDED, { endMs: ENDED })
    // The pass reads it three days ahead: the end kept beside the choice follows.
    w.source = [timed('e1', T0 + 3 * DAY)]
    await w.engine.sync('far')
    // Later deleted at its source: the calendar is read completely and the event is not in it,
    // but its last known end is not a week old.
    w.source = []
    await w.engine.sync('far')
    await w.engine.sync('far')
    expect(await w.exceptions.get(CAL, 'src:e1')).toEqual({ reminders: [] })
    w.now = T0 + 3 * DAY + HOUR + 7 * DAY + 1
    await w.engine.sync('far')
    expect(await w.exceptions.get(CAL, 'src:e1')).toBeNull()
  })

  it('a choice saved again while the pass was looking is neither overwritten nor removed', async () => {
    const w = await world()
    const again = { reminders: [{ minutesBefore: 5 }] }
    const saveAgain = (eventId: string) => async (): Promise<void> => {
      w.afterChoicesRead = async () => {}
      await w.exceptions.replace(CAL, eventId, again, T0, { endMs: T0 + 9 * DAY })
    }
    await w.exceptions.replace(CAL, 'src:moved', { reminders: [] }, ENDED, { endMs: ENDED })
    w.afterChoicesRead = saveAgain('src:moved')
    expect(await w.exceptions.review(T0, () => ({ kind: 'present', endMs: T0 + 3 * DAY }))).toEqual(
      { pruned: 0, refreshed: 0 },
    )
    expect(await w.exceptions.get(CAL, 'src:moved')).toEqual(again)

    await w.exceptions.replace(CAL, 'src:old', { reminders: [] }, ENDED, { endMs: ENDED })
    w.afterChoicesRead = saveAgain('src:old')
    const absent = await w.exceptions.review(T0, (_calendarId, eventId) =>
      eventId === 'src:old' ? { kind: 'absent' } : { kind: 'unread' },
    )
    expect(absent).toEqual({ pruned: 0, refreshed: 0 })
    expect(await w.exceptions.get(CAL, 'src:old')).toEqual(again)
  })

  it('a calendar that could not be read keeps every choice', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    await w.exceptions.replace(CAL, 'src:gone', { reminders: [] }, ENDED, { endMs: ENDED })
    w.source = 'down'
    await w.engine.sync('far')
    expect(await w.exceptions.get(CAL, 'src:gone')).toEqual({ reminders: [] })
  })
})

describe('a reminder drawn (planning#1607)', () => {
  it('is its day, and the event with its hours in the colour of its calendar', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    w.source = [timed('e1', T0 + 2 * HOUR, { location: 'High street' })]
    await w.engine.sync('far')
    w.now = T0 + 90 * MIN
    await w.engine.fire()
    const words = w.raised.at(-1)?.translations?.['en']
    expect(words?.blocks).toEqual([
      {
        kind: 'list',
        sections: [
          {
            title: 'Today (Mon, Jun 1)',
            rows: [
              {
                title: 'Dentist',
                detail: 'High street',
                value: expect.stringMatching(/^\d\d:\d\d.*\u2013\d\d:\d\d/),
                color: '#112233',
                // Closed, the title is the event's already: the line says its day, hours and place.
                brief: words?.body,
              },
            ],
          },
        ],
      },
    ])
    expect(w.raised.at(-1)?.bodyRepeatsContent).toBe(true)
    expect(judgeNotificationBlocks(words?.blocks).ok).toBe(true)
    // The words a phone without the drawing reads are the ones of before.
    expect(words?.body).toContain('High street')
  })
})

describe('the day of a reminder in words (planning#1740)', () => {
  const ROME = 'Europe/Rome'
  interface Said {
    readonly startMs: number
    readonly dueMs: number
    readonly nowMs?: number
    readonly allDay?: boolean
    readonly timeZone?: string
  }
  function said({ startMs, dueMs, nowMs = dueMs - MIN, allDay = false, timeZone = ROME }: Said) {
    const { translations } = reminderNotification(
      'k',
      {
        userId: 'ann',
        calendarId: CAL,
        eventId: 'e1',
        eventKey: 'src:e1',
        occurrenceStartMs: startMs,
        dueMs,
        state: 'planned',
        title: 'Dentist',
        startMs,
        endMs: startMs + HOUR,
        allDay,
        absentReads: 0,
        updatedAt: nowMs,
      },
      [{ kind: 'target', targetId: 'tv' }],
      nowMs,
      timeZone,
      () => '#112233',
    )
    const drawn = (['it', 'en'] as const).map((locale) => {
      const words = translations?.[locale]
      const block = words?.blocks?.[0]
      const section = block?.kind === 'list' ? block.sections[0] : undefined
      // Closed, a phone reads the same line.
      expect(section?.rows[0]?.brief).toBe(words?.body)
      return { body: words?.body, heading: section?.title }
    })
    return { it: drawn[0], en: drawn[1] }
  }

  it('an all-day event of the next day, told the evening before', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    const startMs = Date.UTC(2026, 5, 3)
    w.source = [timed('e1', startMs, { allDay: true, endMs: startMs + DAY })]
    await w.engine.sync('far')
    w.now = Date.UTC(2026, 5, 2, 17, 0) - 30_000
    await w.engine.fire()
    expect(w.raised[0]?.body).toBe('Tomorrow (Wed, Jun 3)')
    expect(w.raised[0]?.translations?.['it']?.body).toBe('Domani (mer 3 giu)')
  })

  it('handed over before midnight and delivered on the day itself: today', async () => {
    const w = await world()
    await w.rules.save('ann', rule(), T0)
    // Tue 00:30 in Rome, due at midnight.
    w.source = [timed('e1', Date.UTC(2026, 5, 1, 22, 30))]
    await w.engine.sync('far')
    w.now = Date.UTC(2026, 5, 1, 21, 59, 30)
    await w.engine.fire()
    expect(w.raised[0]?.notBefore).toBe(Date.UTC(2026, 5, 1, 22, 0))
    expect(w.raised[0]?.translations?.['it']?.body).toBe('Oggi (mar 2 giu), 00:30')
  })

  it('one that leaves late counts from when it leaves', () => {
    const dueMs = Date.UTC(2026, 5, 1, 21, 55)
    const startMs = Date.UTC(2026, 5, 2, 7, 0)
    expect(said({ startMs, dueMs }).it?.body).toBe('Domani (mar 2 giu), 09:00')
    expect(said({ startMs, dueMs, nowMs: dueMs + 10 * MIN }).it?.body).toBe(
      'Oggi (mar 2 giu), 09:00',
    )
  })

  it('names the day and the hour, in words and drawn', () => {
    const { it: italian, en } = said({
      startMs: Date.UTC(2026, 11, 30, 8, 0),
      dueMs: Date.UTC(2026, 11, 29, 8, 0),
    })
    expect(italian).toEqual({
      body: 'Domani (mer 30 dic), 09:00',
      heading: 'Domani (mer 30 dic)',
    })
    expect(en).toEqual({
      body: expect.stringMatching(/^Tomorrow \(Wed, Dec 30\), 09:00/),
      heading: 'Tomorrow (Wed, Dec 30)',
    })
  })

  it('an all-day event is its calendar date in a zone behind UTC too', () => {
    const allDay = { startMs: Date.UTC(2026, 5, 3), allDay: true, timeZone: 'America/Los_Angeles' }
    // 19:00 of the day before there, when UTC is on the 3rd already.
    expect(said({ ...allDay, dueMs: Date.UTC(2026, 5, 3, 2, 0) }).it).toEqual({
      body: 'Domani (mer 3 giu)',
      heading: 'Domani (mer 3 giu)',
    })
    expect(said({ ...allDay, dueMs: Date.UTC(2026, 5, 3, 16, 0) }).it?.body).toBe(
      'Oggi (mer 3 giu)',
    )
  })

  it('counts dates, not hours, over the night of a clock change', () => {
    expect(
      said({ startMs: Date.UTC(2026, 9, 26, 22, 30), dueMs: Date.UTC(2026, 9, 24, 22, 10) }).it
        ?.body,
    ).toBe('Domani (lun 26 ott), 23:30')
    expect(
      said({ startMs: Date.UTC(2026, 2, 29, 22, 10), dueMs: Date.UTC(2026, 2, 28, 22, 50) }).it
        ?.body,
    ).toBe('Tra 2 giorni (lun 30 mar), 00:10')
  })

  it('six days ahead is a number of days, also over the end of the year; seven is a date', () => {
    const dueMs = Date.UTC(2026, 11, 29, 8, 0)
    const at = (days: number) => said({ startMs: dueMs + days * DAY, dueMs })
    expect(at(6).it?.body).toBe('Tra 6 giorni (lun 4 gen), 09:00')
    expect(at(6).en?.body).toMatch(/^In 6 days \(Mon, Jan 4\), 09:00/)
    expect(at(7).it).toEqual({ body: 'mar 5 gen, 09:00', heading: 'Martedì 5 gennaio' })
  })
})
