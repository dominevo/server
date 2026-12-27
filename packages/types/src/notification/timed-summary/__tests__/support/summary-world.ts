/** Stored rules, people, targets and a send door the spec steers, with a clock it moves. */
import type { NotificationTargetsRead } from '../../../../addon/notification-targets.js'
import type { NcSchedule } from '../../../../capabilities/notification-rules.cap.js'
import type { IScopedLogger, LogExtras } from '../../../../interfaces/logging.js'
import type {
  TimedSummaryContent,
  TimedSummaryDelivery,
  TimedSummaryPerson,
  TimedSummaryRule,
  TimedSummarySendOutcome,
  TimedSummarySource,
} from '../../summary-types.js'
import { TimedSummaryEngine } from '../../timed-summary-engine.js'

export const MIN = 60_000
export const HOUR: number = 60 * MIN
export const DAY: number = 24 * HOUR
/** Mon 2026-06-01 19:00 UTC: the end of the first window of `DAILY`. */
export const W0: number = Date.UTC(2026, 5, 1, 19)

export interface TestRule extends TimedSummaryRule {
  readonly schedule: NcSchedule
  readonly targetIds: readonly string[]
  readonly deviceId?: number
}

type Source = TimedSummarySource<TestRule, null, string, TimedSummaryPerson>

export interface LogLine {
  readonly level: string
  readonly message: string
  readonly extras: LogExtras
}

export function sendAt(hour: number, minute = 0, timezone = 'UTC'): NcSchedule {
  const endMinute = hour * 60 + minute
  return {
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: endMinute - 1, endMinute }],
    timezone,
  }
}

export function rule(patch: Partial<TestRule> = {}): TestRule {
  return {
    id: 'r1',
    ownerUserId: 'ann',
    enabled: true,
    rev: 1,
    createdAt: W0 - 30 * DAY,
    schedule: sendAt(19),
    targetIds: ['phone'],
    ...patch,
  }
}

export interface SummaryWorld {
  now: number
  readonly rows: Map<string, TestRule>
  readonly lines: LogLine[]
  readonly sent: TimedSummaryDelivery<TestRule, null, string>[]
  people: () => Promise<readonly TimedSummaryPerson[]>
  targets: () => Promise<NotificationTargetsRead>
  build: () => Promise<TimedSummaryContent<string>>
  answer: (targetId: string) => TimedSummarySendOutcome
  /** Runs before a ledger is written; a throw is a store that cannot write. */
  beforeNote: () => void
  /** An engine over the same rows: a second one is the hub after a restart. */
  readonly engine: (patch?: Partial<Source>) => { readonly tick: () => Promise<void> }
  readonly said: (what: string) => readonly LogLine[]
}

export function summaryWorld(...rules: readonly TestRule[]): SummaryWorld {
  const rows = new Map(rules.map((row) => [row.id, row]))
  const lines: LogLine[] = []
  const log =
    (level: string) =>
    (message: string, extras: LogExtras = {}): void => {
      lines.push({ level, message, extras })
    }
  const logger: IScopedLogger = {
    debug: log('debug'),
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    child: () => logger,
    withTags: () => logger,
  }
  const target = (id: string, ownerUserId?: string) => ({
    id,
    name: id,
    kind: 'app',
    addonId: 'x',
    enabled: true,
    ...(ownerUserId === undefined ? {} : { ownerUserId }),
  })
  const w: SummaryWorld = {
    now: W0 + MIN,
    rows,
    lines,
    sent: [],
    people: async () => [
      { id: 'ann', isAdmin: false },
      { id: 'root', isAdmin: true },
    ],
    targets: async () => ({
      targets: [target('phone'), target('chat'), target('bobs', 'bob')],
      unreadable: [],
    }),
    build: async () => ({ kind: 'message', message: 'hello', facts: { items: 2 } }),
    answer: () => ({ kind: 'settled' }),
    beforeNote: () => {},
    said: (what) => lines.filter((line) => line.message.includes(what)),
    engine: (patch = {}) =>
      new TimedSummaryEngine<TestRule, null, string, TimedSummaryPerson>({
        name: 'release summary',
        keyPrefix: 'rel:v1',
        lookbackMs: 36 * HOUR,
        store: {
          list: async () => ({ rules: [...rows.values()], unreadable: [] }),
          get: async (id) => rows.get(id) ?? null,
          note: async (id, change) => {
            w.beforeNote()
            const current = rows.get(id)
            if (current === undefined) return false
            const { generatedAt, progress, lastSentAt, ...kept } = current
            rows.set(id, { ...kept, ...change({ generatedAt, progress, lastSentAt }) })
            return true
          },
        },
        plan: ({ schedule, targetIds }) =>
          targetIds.length === 0
            ? { ok: false, fields: ['targetIds'] }
            : { ok: true, plan: { config: null, schedule, targetIds } },
        people: () => w.people(),
        accessOf: (person) =>
          person === undefined
            ? { kind: 'refused', why: 'its owner no longer exists' }
            : { kind: 'allowed' },
        build: () => w.build(),
        targets: () => w.targets(),
        send: async (delivery) => {
          w.sent.push(delivery)
          return w.answer(delivery.targetId)
        },
        logger,
        now: () => w.now,
        ...patch,
      }),
  }
  return w
}
