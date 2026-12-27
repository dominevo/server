/** A calendars builtin's stores, with a source, people, targets and a send door the spec steers. */
import {
  createRecordsAccess,
  defaultCalendarNotifications,
  type CalendarAccess,
  type CalendarEvent,
  type CalendarListEventsCheckedResult,
  type CalendarPerson,
  type ICalendarSourceProvider,
  type IScopedLogger,
  type NotificationRaiseInput,
  type NotificationRaiseResult,
  type NotificationTargetRef,
} from '@dominevo/types'
import { makeRecordsWorld } from '../../../sqlite-storage/__tests__/support/records-world.js'
import { CalendarNotifyStore } from '../../calendar-notify-store.js'
import { CalendarDigestProducer } from '../../digest/digest-producer.js'
import type { DigestConfig, DigestRuleBody } from '../../digest/digest-rule.js'
import { DigestStore } from '../../digest/digest-store.js'
import { calendarsRecordKinds } from '../../record-kinds.js'
import { targetsHub, type TargetsHub } from '../../../shared/__tests__/targets-hub.js'

export const MIN = 60_000
export const HOUR: number = 60 * MIN
export const DAY: number = 24 * HOUR
/** Mon 2026-06-01 07:00 UTC: the end of the first window of `CONFIG`. */
export const W0: number = Date.UTC(2026, 5, 1, 7, 0)

export interface TestLogger extends IScopedLogger {
  readonly lines: string[]
}

export function testLogger(): TestLogger {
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

/** Every day at 07:00 UTC, to one target. */
export const CONFIG: DigestConfig = {
  horizonDays: 7,
  deliverEmpty: false,
  schedule: {
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 419, endMinute: 420 }],
    timezone: 'UTC',
  },
  targetIds: ['phone'],
  priority: 3,
}

export function digestBodyRow(patch: Partial<DigestRuleBody> = {}): DigestRuleBody {
  return {
    ownerUserId: 'ann',
    name: 'Morning',
    enabled: true,
    config: { ...CONFIG },
    rev: 1,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  }
}

export function person(id: string, access: CalendarAccess = 'allowed'): CalendarPerson {
  return { id, isAdmin: false, access }
}

function target(id: string, extra: Partial<NotificationTargetRef> = {}): NotificationTargetRef {
  return { id, name: id, kind: 'app', addonId: 'x', enabled: true, ...extra }
}

export interface DigestWorld {
  readonly store: DigestStore
  readonly reminders: CalendarNotifyStore
  readonly logger: TestLogger
  readonly raised: NotificationRaiseInput[]
  /** A producer over the same stores: a second one is the hub after a restart. */
  readonly producer: () => CalendarDigestProducer
  /** Leaves a row that is not a rule under that id. */
  readonly corrupt: (kind: 'digest-rules' | 'notify-user', id: string) => Promise<void>
  now: number
  events: readonly CalendarEvent[]
  /** What the source does: answers, throws, or lists its calendar and cannot read it. */
  source: 'up' | 'down' | 'unread'
  /** The sources that run, and the ones that are installed. */
  running: boolean
  installed: readonly string[]
  /** The list of installed sources never answers. */
  installedNever: boolean
  users: readonly CalendarPerson[]
  failUsers: boolean
  /** Where the notification targets are read from, addon by addon. */
  readonly hub: TargetsHub
  failTargets: boolean
  answer: (input: NotificationRaiseInput) => NotificationRaiseResult
  /** How long one calendar, or one list of them, may take. */
  readTimeoutMs: number
  /** The calendars the source lists; the events are in `work`. */
  calendarIds: readonly string[]
  duringRead: (calendarIds: readonly string[]) => Promise<void>
}

export async function digestWorld(): Promise<DigestWorld> {
  const recordsWorld = makeRecordsWorld()
  await recordsWorld.provider.init()
  const transport = recordsWorld.transportFor('calendars')
  const records = createRecordsAccess({ owner: 'calendars', transport, secrets: null })
  await records.declare(calendarsRecordKinds)
  const store = DigestStore.of(records)
  const reminders = CalendarNotifyStore.of(records)
  const logger = testLogger()
  const raised: NotificationRaiseInput[] = []
  const provider: ICalendarSourceProvider = {
    listCalendars: async () => {
      if (w.source === 'down') throw new Error('source is down')
      return w.calendarIds.map((id) => ({
        id,
        name: id === 'work' ? 'Work' : id,
        source: 'addon',
        enabled: true,
        writes: [],
      }))
    },
    listEvents: async () => [],
    listEventsChecked: async (input): Promise<CalendarListEventsCheckedResult> => {
      await w.duringRead(input.calendarIds ?? [])
      if (w.source === 'unread') {
        return { events: [], unread: [{ calendarId: 'work', reason: 'unreachable' }] }
      }
      return {
        events: w.events.filter((e) => e.endMs > input.startMs && e.startMs < input.endMs),
        unread: [],
      }
    },
  }
  const w: DigestWorld = {
    store,
    reminders,
    logger,
    raised,
    corrupt: async (kind, id) => {
      await transport.put({ kind, record: { id, data: { ownerUserId: 'ann', broken: true } } })
    },
    now: W0 + MIN,
    events: [
      {
        id: 'e1',
        calendarId: 'work',
        title: 'Dentist',
        startMs: W0 + 3 * HOUR,
        endMs: W0 + 4 * HOUR,
      },
    ],
    source: 'up',
    running: true,
    installed: ['src'],
    installedNever: false,
    users: [person('ann'), person('bob'), { ...person('root'), isAdmin: true }],
    failUsers: false,
    hub: targetsHub([
      target('phone'),
      target('chat', { addonId: 'chats' }),
      target('bobs', { ownerUserId: 'bob' }),
    ]),
    failTargets: false,
    answer: () => ({ recipient: 0, status: 'queued', deliveryId: 'd' }),
    readTimeoutMs: 1_000,
    calendarIds: ['work'],
    duringRead: async () => {},
    producer: () =>
      new CalendarDigestProducer({
        store,
        people: async () => {
          if (w.failUsers) throw new Error('users are down')
          return w.users
        },
        targets: async () => {
          if (w.failTargets) throw new Error('targets are down')
          return w.hub.read()
        },
        read: {
          sources: () => (w.running ? [{ id: 'src', provider }] : []),
          timeoutMs: w.readTimeoutMs,
          logger,
        },
        installedSources: () =>
          w.installedNever ? new Promise(() => {}) : Promise.resolve(w.installed),
        raise: async (input) => {
          raised.push(input)
          return { results: [w.answer(input)] }
        },
        colorsOf: async () => (id) => (id === 'src:work' ? '#112233' : '#445566'),
        logger,
        now: () => w.now,
      }),
  }
  return w
}

/** Mutes that person's calendar notifications until then; `null` = until switched back on. */
export async function mute(w: DigestWorld, userId: string, untilMs: number | null): Promise<void> {
  await w.reminders.save(userId, { ...defaultCalendarNotifications(), mute: { untilMs } }, w.now)
}

/** The targets the send door took a digest for, in order. */
export function sentTo(w: DigestWorld): string[] {
  return w.raised.flatMap((input) =>
    input.recipients.flatMap((to) => (to.kind === 'target' ? [to.targetId] : [])),
  )
}
