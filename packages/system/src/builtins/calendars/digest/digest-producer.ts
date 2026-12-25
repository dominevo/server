/**
 * Sends the calendar digests (planning#1452). When a window of a rule's schedule has closed, the
 * coming events are read once and handed to `notification-send`, one raise per target.
 *
 * The owner must exist, be enabled and still see the calendars when a digest is sent. Without that
 * the window is closed unsent and the rule stays.
 *
 * A window is DONE only when every target answered for good, and what is done is stored per target,
 * so a restart in the middle goes on where it stopped. Whatever cannot be known now (the people,
 * a calendar, a target, the send door) leaves the window owed: it is tried again until a
 * newer window closes or it is 36 hours old, and giving up names who missed it and why. A target
 * of an addon that is installed and not running is such an unknown. The occurrence key names the rule and the window, so
 * the send door drops a second raise of the same digest to the same target.
 */
import {
  calendarAccessOf,
  DEFAULT_LOCALE,
  findLastClosedWindow,
  SUPPORTED_LOCALES,
  type CalendarEvent,
  type CalendarPerson,
  type ClosedWindow,
  type IScopedLogger,
  type Locale,
  type NotificationRaiseInput,
  type NotificationRaiseOutput,
  type NotificationTargetsRead,
} from '@dominevo/types'
import { usableDestinations, type UsableDestinations } from '../calendar-destinations.js'
import { messageOf } from '../calendars-write-access.js'
import { readDigestCalendars, type DigestReadDeps } from './digest-read.js'
import {
  DigestConfigSchema,
  type DigestConfig,
  type DigestProgress,
  type DigestRule,
} from './digest-rule.js'
import type { DigestStore } from './digest-store.js'
import { digestWords, type DigestWords } from './digest-text.js'

/** What a digest says: in the default language, and in every other the hub speaks. */
type DigestMessage = Required<Pick<NotificationRaiseInput, 'title' | 'body' | 'translations'>>

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export const DIGEST_TICK_MS: number = MINUTE_MS
/** How long a closed window stays owed. */
export const DIGEST_LOOKBACK_MS: number = 36 * HOUR_MS
/** How long a digest waits for a calendar that cannot be read before it leaves without it. */
export const DIGEST_UNREAD_GRACE_MS: number = 10 * MINUTE_MS
const RETRY_UNREAD_MS = 2 * MINUTE_MS
const RETRY_UNSEEN_TARGET_MS = 5 * MINUTE_MS
const RETRY_MAX_MS = HOUR_MS

export interface DigestProducerDeps extends DigestReadDeps {
  readonly store: Pick<DigestStore, 'list' | 'get' | 'update'>
  /** Everybody and whether they may see the calendars NOW. A throw: could not be read. */
  readonly people: () => Promise<readonly CalendarPerson[]>
  readonly targets: () => Promise<NotificationTargetsRead>
  readonly raise: (input: NotificationRaiseInput) => Promise<NotificationRaiseOutput>
  readonly logger: IScopedLogger
  readonly now: () => number
}

interface DueDigest {
  readonly rule: DigestRule
  readonly config: DigestConfig
  readonly window: ClosedWindow
}

interface Waiting {
  readonly windowEndMs: number
  readonly untilMs: number
  readonly why: string
}

type TargetOutcome =
  | { readonly kind: 'settled'; readonly why?: string }
  | { readonly kind: 'owed'; readonly why: string; readonly retryMs: number }

const NO_ACCESS = {
  gone: 'its owner no longer exists',
  disabled: 'its owner is disabled',
  'not-allowed': 'its owner may not see the calendars',
} as const

const TARGET_GONE: readonly string[] = ['unknown-target', 'target-disabled', 'too-late']

export function digestOccurrenceKey(ruleId: string, windowEndMs: number): string {
  return `dig:v1:${ruleId}:${String(windowEndMs)}`
}

/** `unseenWhy`: why the target could not be looked at; `null` when it was seen just now. */
function outcomeOf(output: NotificationRaiseOutput, unseenWhy: string | null): TargetOutcome {
  const [result] = output.results
  if (result === undefined) return { kind: 'owed', why: 'no answer', retryMs: MINUTE_MS }
  if (result.status === 'queued' || result.status === 'duplicate') return { kind: 'settled' }
  if (result.status === 'failed') return { kind: 'owed', why: 'not stored', retryMs: MINUTE_MS }
  if (result.reason === 'unknown-target' && unseenWhy !== null) {
    return { kind: 'owed', why: unseenWhy, retryMs: RETRY_UNSEEN_TARGET_MS }
  }
  if (TARGET_GONE.includes(result.reason)) return { kind: 'settled', why: result.reason }
  if (result.reason === 'rate-limited') {
    const wait = result.retryAfterMs ?? RETRY_UNREAD_MS
    return {
      kind: 'owed',
      why: result.reason,
      retryMs: Math.min(RETRY_MAX_MS, Math.max(MINUTE_MS, wait)),
    }
  }
  return { kind: 'owed', why: result.reason, retryMs: RETRY_MAX_MS }
}

export class CalendarDigestProducer {
  private running = false
  private timer: ReturnType<typeof setInterval> | null = null
  /** Rule id -> when its owed window is tried again, and what it waits for. */
  private readonly waiting = new Map<string, Waiting>()
  /** What was already logged about a window: once, not once per tick. */
  private logged = new Set<string>()

  constructor(private readonly deps: DigestProducerDeps) {}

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
  async tick(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      const { rules, unreadable } = await this.deps.store.list()
      for (const { id: ruleId } of unreadable) {
        this.logOnce(`${ruleId}:row`, 'calendar digest not sent: its stored rule cannot be read', {
          ruleId,
        })
      }
      for (const rule of rules) {
        try {
          await this.giveUpExpired(rule)
        } catch (err: unknown) {
          this.deps.logger.warn('calendar digest too late to send could not be closed yet', {
            meta: { ruleId: rule.id, error: messageOf(err) },
          })
        }
      }
      const due = rules.flatMap((rule) => this.dueOf(rule) ?? [])
      if (due.length === 0) return
      const people = await this.deps.people()
      for (const digest of due) {
        try {
          await this.run(digest, people)
        } catch (err: unknown) {
          this.owe(digest, `failed: ${messageOf(err)}`, MINUTE_MS)
        }
      }
    } catch (err: unknown) {
      this.deps.logger.warn('calendar digests not sent this pass; they stay owed', {
        meta: { error: messageOf(err) },
      })
    } finally {
      this.running = false
    }
  }

  private logOnce(
    key: string,
    message: string,
    meta: Readonly<Record<string, unknown>>,
    level: 'warn' | 'error' = 'warn',
  ): void {
    if (this.logged.has(key)) return
    if (this.logged.size >= 1000) this.logged = new Set()
    this.logged.add(key)
    this.deps.logger[level](message, { meta: { ...meta } })
  }

  private dueOf(rule: DigestRule): DueDigest | null {
    if (!rule.enabled) return null
    const parsed = DigestConfigSchema.safeParse(rule.config)
    if (!parsed.success) {
      this.logOnce(
        `${rule.id}:config:${String(rule.rev)}`,
        'calendar digest not sent: its stored settings cannot be used',
        { ruleId: rule.id, fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
      )
      return null
    }
    const now = this.deps.now()
    const window = findLastClosedWindow({
      schedule: parsed.data.schedule,
      nowMs: now,
      lookbackMs: DIGEST_LOOKBACK_MS,
    })
    if (window === null || (rule.generatedAt ?? 0) >= window.endMs) return null
    const wait = this.waiting.get(rule.id)
    if (wait !== undefined && wait.windowEndMs === window.endMs && now < wait.untilMs) return null
    return { rule, config: parsed.data, window }
  }

  private owe(digest: DueDigest, why: string, retryMs: number): void {
    const { rule, window } = digest
    this.waiting.set(rule.id, {
      windowEndMs: window.endMs,
      untilMs: this.deps.now() + retryMs,
      why,
    })
    this.logOnce(
      `${rule.id}:${String(window.endMs)}:${why}`,
      'calendar digest not sent yet; it stays owed',
      { ruleId: rule.id, windowEndMs: window.endMs, why },
    )
  }

  /** Who did not get a window that is given up, and what it was waiting for. */
  private missedOf(rule: DigestRule, progress: DigestProgress): Record<string, unknown> {
    const parsed = DigestConfigSchema.safeParse(rule.config)
    const chosen = parsed.success ? parsed.data.targetIds : []
    const waited = this.waiting.get(rule.id)
    return {
      ruleId: rule.id,
      windowEndMs: progress.windowEndMs,
      dropped: chosen.filter((id) => !progress.settledTargetIds.includes(id)),
      why:
        waited?.windowEndMs === progress.windowEndMs
          ? waited.why
          : 'not known: the hub was restarted since',
    }
  }

  /** Closes a window that was tried, never completed and is now too old to send. */
  private async giveUpExpired(rule: DigestRule): Promise<void> {
    const { progress } = rule
    if (!rule.enabled || progress === undefined) return
    if (progress.windowEndMs <= (rule.generatedAt ?? 0)) return
    if (this.deps.now() - progress.windowEndMs <= DIGEST_LOOKBACK_MS) return
    this.deps.logger.warn('calendar digest given up: too late to send it', {
      meta: this.missedOf(rule, progress),
    })
    this.waiting.delete(rule.id)
    await this.deps.store.update(rule.id, ({ progress: _expired, ...current }) => ({
      ...current,
      generatedAt: Math.max(current.generatedAt ?? 0, progress.windowEndMs),
    }))
  }

  /** Notes the window as being tried; answers since when, and which targets are done with. */
  private async begin(
    digest: DueDigest,
  ): Promise<{ readonly firstTriedMs: number; readonly settled: readonly string[] } | null> {
    const { rule, window } = digest
    const known = rule.progress
    if (known?.windowEndMs === window.endMs) {
      return { firstTriedMs: known.firstTriedMs, settled: known.settledTargetIds }
    }
    if (known !== undefined && known.windowEndMs > (rule.generatedAt ?? 0)) {
      this.deps.logger.warn('calendar digest never completed; a newer one takes its place', {
        meta: { ...this.missedOf(rule, known), newer: window.endMs },
      })
    }
    const firstTriedMs = this.deps.now()
    const stored = await this.deps.store.update(rule.id, (current) => ({
      ...current,
      progress: { windowEndMs: window.endMs, firstTriedMs, settledTargetIds: [] },
    }))
    return stored === null ? null : { firstTriedMs, settled: [] }
  }

  private async settleTarget(digest: DueDigest, targetId: string, sent: boolean): Promise<void> {
    const windowEndMs = digest.window.endMs
    await this.deps.store.update(digest.rule.id, (current) => {
      const progress =
        current.progress?.windowEndMs === windowEndMs
          ? current.progress
          : { windowEndMs, firstTriedMs: this.deps.now(), settledTargetIds: [] }
      return {
        ...current,
        ...(sent ? { lastSentAt: this.deps.now() } : {}),
        progress: {
          ...progress,
          settledTargetIds: [...new Set([...progress.settledTargetIds, targetId])],
        },
      }
    })
  }

  private async finish(digest: DueDigest, how: string, meta: Record<string, unknown> = {}) {
    const { rule, window } = digest
    await this.deps.store.update(rule.id, ({ progress: _done, ...current }) => ({
      ...current,
      generatedAt: Math.max(current.generatedAt ?? 0, window.endMs),
    }))
    this.waiting.delete(rule.id)
    this.deps.logger.info(`calendar digest ${how}`, {
      meta: { ruleId: rule.id, windowEndMs: window.endMs, ...meta },
    })
  }

  private async run(digest: DueDigest, people: readonly CalendarPerson[]): Promise<void> {
    const { deps } = this
    const { rule, config, window } = digest
    const now = deps.now()
    const access = calendarAccessOf(people, rule.ownerUserId)
    if (access === 'unknown') {
      this.owe(digest, 'the access of its owner cannot be read', RETRY_UNREAD_MS)
      return
    }
    if (access !== 'allowed') {
      await this.finish(digest, `not sent: ${NO_ACCESS[access]}`, { ownerUserId: rule.ownerUserId })
      return
    }
    const progress = await this.begin(digest)
    if (progress === null) return
    const eventWindow = { startMs: now, endMs: now + config.horizonDays * DAY_MS }
    const { events, missing } = await readDigestCalendars(deps, config, eventWindow)
    if (missing.length > 0) {
      if (events.length === 0 || now - progress.firstTriedMs < DIGEST_UNREAD_GRACE_MS) {
        this.owe(digest, `calendars not read: ${missing.join('; ')}`, RETRY_UNREAD_MS)
        return
      }
      deps.logger.warn('calendar digest sent without the calendars that cannot be read', {
        meta: { ruleId: rule.id, windowEndMs: window.endMs, missing },
      })
    }
    if (events.length === 0 && !config.deliverEmpty) {
      await this.finish(digest, 'not sent: nothing planned')
      return
    }
    await this.handOver(digest, progress.settled, events, now, people)
  }

  private async handOver(
    digest: DueDigest,
    settled: readonly string[],
    events: readonly CalendarEvent[],
    now: number,
    people: readonly CalendarPerson[],
  ): Promise<void> {
    const { deps } = this
    const { rule, config, window } = digest
    const meta = { ruleId: rule.id, windowEndMs: window.endMs }
    const left = [...new Set(config.targetIds)].filter((id) => !settled.includes(id))
    const usable = await usableDestinations(
      {
        targets: deps.targets,
        isAdmin: async (userId) => people.some((person) => person.id === userId && person.isAdmin),
        logger: deps.logger,
      },
      { what: 'calendar digest', userId: rule.ownerUserId, chosen: left, meta },
    )
    const wordsIn = (locale: Locale): DigestWords =>
      digestWords(locale, events, now, config.horizonDays)
    const message: DigestMessage = {
      ...wordsIn(DEFAULT_LOCALE),
      translations: Object.fromEntries(
        SUPPORTED_LOCALES.map((locale) => [locale, wordsIn(locale)] as const),
      ),
    }
    let owed: Extract<TargetOutcome, { kind: 'owed' }> | null = null
    let handedOver = 0
    for (const targetId of usable.ids) {
      // The rule as it is NOW: edited, switched off or deleted while the calendars were read, it
      // is looked at again from the start on the next pass.
      const current = await deps.store.get(rule.id)
      if (current === null || !current.enabled || current.rev !== rule.rev) {
        deps.logger.info('calendar digest changed while it was prepared; looked at again', { meta })
        return
      }
      const outcome = await this.raise(digest, targetId, message, usable)
      if (outcome.kind === 'owed') {
        if (owed === null || outcome.retryMs < owed.retryMs) owed = outcome
        continue
      }
      if (outcome.why === undefined) handedOver += 1
      else {
        deps.logger.warn('calendar digest: a chosen destination cannot be used', {
          meta: { ...meta, targetId, reason: outcome.why },
        })
      }
      await this.settleTarget(digest, targetId, outcome.why === undefined)
    }
    if (owed !== null) {
      this.owe(digest, owed.why, owed.retryMs)
      return
    }
    await this.finish(digest, 'handed over', { events: events.length, targets: handedOver })
  }

  private async raise(
    digest: DueDigest,
    targetId: string,
    message: DigestMessage,
    { unseen, unseenWhy }: UsableDestinations,
  ): Promise<TargetOutcome> {
    const { rule, config, window } = digest
    try {
      return outcomeOf(
        await this.deps.raise({
          occurrenceKey: digestOccurrenceKey(rule.id, window.endMs),
          recipients: [{ kind: 'target', targetId }],
          ...message,
          category: 'home',
          priority: config.priority,
          notAfter: window.endMs + DIGEST_LOOKBACK_MS,
        }),
        unseen.has(targetId) ? unseenWhy : null,
      )
    } catch (err: unknown) {
      return { kind: 'owed', why: messageOf(err), retryMs: MINUTE_MS }
    }
  }
}
