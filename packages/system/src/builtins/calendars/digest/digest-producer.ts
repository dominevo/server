/**
 * The calendar digests (planning#1452) as a timed summary: what a digest reads, says and to whom.
 * When one is due, that it leaves once per target and what happens when it cannot is the shared
 * engine's (D1291, `TimedSummaryEngine` in `@dominevo/types`).
 *
 * The owner must exist, be enabled and still see the calendars when a digest is sent. Without that
 * the window is closed unsent and the rule stays. A calendar that cannot be read is waited for ten
 * minutes, and never read as an empty one.
 */
import {
  calendarAccessOf,
  DEFAULT_LOCALE,
  keepInFrontField,
  keepInFrontMinOf,
  raiseTimedSummary,
  SUPPORTED_LOCALES,
  TimedSummaryEngine,
  type CalendarEvent,
  type CalendarPerson,
  type IScopedLogger,
  type Locale,
  type NotificationRaiseInput,
  type NotificationRaiseOutput,
  type NotificationTargetsRead,
  type TimedSummaryAccess,
  type TimedSummaryBuildInput,
  type TimedSummaryContent,
  type TimedSummaryDelivery,
  type TimedSummaryPlanRead,
  type TimedSummaryRaiseMessage,
  type TimedSummarySendOutcome,
  type TimedSummaryStore,
} from '@dominevo/types'
import type { CalendarColorOf } from '../calendar-blocks.js'
import { digestReadWorstMs, readDigestCalendars, type DigestReadDeps } from './digest-read.js'
import {
  DIGEST_KIND_ID,
  DigestConfigSchema,
  type DigestConfig,
  type DigestRule,
} from './digest-rule.js'
import type { DigestStore } from './digest-store.js'
import { digestBlocks, digestWords, type DigestWords } from './digest-text.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

const DIGEST_TICK_MS = MINUTE_MS
/** How long a closed window stays owed. */
const DIGEST_LOOKBACK_MS = 36 * HOUR_MS
/** How long a digest waits for a calendar that cannot be read before it leaves without it. */
const DIGEST_UNREAD_GRACE_MS = 10 * MINUTE_MS
/** What preparing a digest takes beside reading the calendars: the colours and the words. */
const DIGEST_PREPARE_MS = MINUTE_MS
/** The start of every occurrence key: with another one, a digest half sent would leave twice. */
const DIGEST_KEY_PREFIX = 'dig:v1'

const NO_ACCESS = {
  gone: 'its owner no longer exists',
  disabled: 'its owner is disabled',
  'not-allowed': 'its owner may not see the calendars',
} as const

export interface DigestProducerDeps extends DigestReadDeps {
  readonly store: Pick<DigestStore, 'list' | 'get' | 'update'>
  /** Everybody and whether they may see the calendars NOW. A throw: could not be read. */
  readonly people: () => Promise<readonly CalendarPerson[]>
  readonly targets: () => Promise<NotificationTargetsRead>
  readonly raise: (input: NotificationRaiseInput) => Promise<NotificationRaiseOutput>
  /** The colours that person sees the calendars in; it never throws. */
  readonly colorsOf: (userId: string) => Promise<CalendarColorOf>
  readonly logger: IScopedLogger
  readonly now: () => number
}

type DigestBuildInput = TimedSummaryBuildInput<DigestRule, DigestConfig, CalendarPerson>
type DigestDelivery = TimedSummaryDelivery<DigestRule, DigestConfig, TimedSummaryRaiseMessage>

function planOf(rule: DigestRule): TimedSummaryPlanRead<DigestConfig> {
  const parsed = DigestConfigSchema.safeParse(rule.config)
  if (!parsed.success) {
    return { ok: false, fields: parsed.error.issues.map((issue) => issue.path.join('.')) }
  }
  const { data: config } = parsed
  return { ok: true, plan: { config, schedule: config.schedule, targetIds: config.targetIds } }
}

function accessOf(person: CalendarPerson | undefined): TimedSummaryAccess {
  const access = person === undefined ? 'gone' : calendarAccessOf([person], person.id)
  if (access === 'allowed') return { kind: 'allowed' }
  if (access === 'unknown') {
    return { kind: 'unknown', why: 'the access of its owner cannot be read' }
  }
  return { kind: 'refused', why: NO_ACCESS[access] }
}

function summaryStoreOf(store: DigestProducerDeps['store']): TimedSummaryStore<DigestRule> {
  return {
    list: () => store.list(),
    get: (id) => store.get(id),
    note: async (id, change) => {
      const stored = await store.update(
        id,
        ({ generatedAt, progress, lastSentAt, ...current }) => ({
          ...current,
          ...change({
            ...(generatedAt === undefined ? {} : { generatedAt }),
            ...(progress === undefined ? {} : { progress }),
            ...(lastSentAt === undefined ? {} : { lastSentAt }),
          }),
        }),
      )
      return stored !== null
    },
  }
}

export class CalendarDigestProducer {
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly engine: TimedSummaryEngine<
    DigestRule,
    DigestConfig,
    TimedSummaryRaiseMessage,
    CalendarPerson
  >

  constructor(private readonly deps: DigestProducerDeps) {
    const { people, targets, logger, now } = deps
    this.engine = new TimedSummaryEngine({
      name: 'calendar digest',
      keyPrefix: DIGEST_KEY_PREFIX,
      lookbackMs: DIGEST_LOOKBACK_MS,
      // Above the slowest read: one cut off by the engine is never "some calendars are missing", so
      // the digest would stay owed instead of leaving without them after the grace.
      callLimitMs: digestReadWorstMs(deps.read.timeoutMs) + DIGEST_PREPARE_MS,
      store: summaryStoreOf(deps.store),
      plan: planOf,
      people,
      accessOf,
      build: (input) => this.build(input),
      targets,
      send: (delivery) => this.send(delivery),
      logger,
      now,
    })
  }

  start(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => void this.tick(), DIGEST_TICK_MS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** One pass over every rule. Never overlaps itself. */
  tick(): Promise<void> {
    return this.engine.tick()
  }

  private async build(
    input: DigestBuildInput,
  ): Promise<TimedSummaryContent<TimedSummaryRaiseMessage>> {
    const { rule, plan, window, nowMs, firstTriedMs } = input
    const { config } = plan
    const eventWindow = { startMs: nowMs, endMs: nowMs + config.horizonDays * DAY_MS }
    const { events, missing } = await readDigestCalendars(this.deps, config, eventWindow)
    if (missing.length > 0) {
      if (events.length === 0 || nowMs - firstTriedMs < DIGEST_UNREAD_GRACE_MS) {
        return { kind: 'unread', why: `calendars not read: ${missing.join('; ')}` }
      }
      this.deps.logger.warn('calendar digest sent without the calendars that cannot be read', {
        meta: { ruleId: rule.id, windowEndMs: window.endMs, missing },
      })
    }
    if (events.length === 0 && !config.deliverEmpty) {
      return { kind: 'nothing', why: 'nothing planned' }
    }
    const message = await this.messageOf(rule, config, events, nowMs)
    return { kind: 'message', message, facts: { events: events.length } }
  }

  /** What a digest says: in the default language, and in every other the hub speaks. */
  private async messageOf(
    rule: DigestRule,
    config: DigestConfig,
    events: readonly CalendarEvent[],
    nowMs: number,
  ): Promise<TimedSummaryRaiseMessage> {
    const wordsIn = (locale: Locale): DigestWords =>
      digestWords(locale, events, nowMs, config.horizonDays)
    const colorOf = await this.deps.colorsOf(rule.ownerUserId)
    return {
      ...wordsIn(DEFAULT_LOCALE),
      translations: Object.fromEntries(
        SUPPORTED_LOCALES.map((locale) => {
          const blocks = digestBlocks(locale, events, nowMs, colorOf)
          return [locale, { ...wordsIn(locale), ...(blocks === undefined ? {} : { blocks }) }]
        }),
      ),
      // The body is the list in words: a phone that draws the list shows its first events.
      bodyRepeatsContent: true,
      category: 'home',
      priority: config.priority,
      ...keepInFrontField(keepInFrontMinOf(DIGEST_KIND_ID, rule.delivery?.keepInFrontMin)),
    }
  }

  private send(delivery: DigestDelivery): Promise<TimedSummarySendOutcome> {
    const { rule, window, targetId } = delivery
    return raiseTimedSummary(this.deps.raise, delivery, (refusal) =>
      this.deps.logger.warn('calendar digest sent without its drawing', {
        meta: { ruleId: rule.id, windowEndMs: window.endMs, targetId, refusal },
      }),
    )
  }
}
