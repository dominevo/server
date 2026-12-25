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
 * newer window closes, it is 36 hours old or nothing is planned any more, and giving up names who
 * missed it and why. A target of an addon that is installed and not running is such an unknown.
 * What is owed is logged when it starts, when it changes and when it ends, not at every try. The occurrence key names the rule and the window, so
 * the send door drops a second raise of the same digest to the same target.
 */
import {
  calendarAccessOf,
  DEFAULT_LOCALE,
  findLastClosedWindow,
  raiseDrawn,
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
import {
  logLeftOut,
  refusalReason,
  sameMisses,
  usableDestinations,
  type DestinationMiss,
  type DestinationMissReason,
} from '../calendar-destinations.js'
import type { CalendarColorOf } from '../calendar-blocks.js'
import { messageOf } from '../calendars-write-access.js'
import { readDigestCalendars, type DigestReadDeps } from './digest-read.js'
import {
  DigestConfigSchema,
  type DigestConfig,
  type DigestProgress,
  type DigestRule,
} from './digest-rule.js'
import type { DigestStore } from './digest-store.js'
import { digestBlocks, digestWords, type DigestWords } from './digest-text.js'

/** What a digest says: in the default language, and in every other the hub speaks. */
type DigestMessage = Pick<NotificationRaiseInput, 'title' | 'body' | 'translations'>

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
  /** The colours that person sees the calendars in; it never throws. */
  readonly colorsOf: (userId: string) => Promise<CalendarColorOf>
  readonly logger: IScopedLogger
  readonly now: () => number
}

interface DueDigest {
  readonly rule: DigestRule
  readonly config: DigestConfig
  readonly window: ClosedWindow
}

/** Which destinations a try left without the digest. */
interface Without {
  readonly owed: readonly DestinationMiss[]
  readonly leftOut: readonly DestinationMiss[]
}

interface Waiting extends Without {
  readonly windowEndMs: number
  readonly untilMs: number
  readonly why: string
}

type TargetOutcome =
  | { readonly kind: 'settled'; readonly why?: DestinationMissReason }
  | {
      readonly kind: 'owed'
      readonly why: DestinationMissReason
      readonly detail?: string
      readonly retryMs: number
    }

const DESTINATIONS_OWED = 'destinations could not take it yet'
const NOT_KEPT = 'what the earlier try waited for is not known any more'

const NO_ACCESS = {
  gone: 'its owner no longer exists',
  disabled: 'its owner is disabled',
  'not-allowed': 'its owner may not see the calendars',
} as const

const TARGET_GONE: readonly string[] = ['unknown-target', 'target-disabled', 'too-late']

export function digestOccurrenceKey(ruleId: string, windowEndMs: number): string {
  return `dig:v1:${ruleId}:${String(windowEndMs)}`
}

function notStored(detail: string): TargetOutcome {
  return { kind: 'owed', why: 'not-stored', detail, retryMs: MINUTE_MS }
}

function outcomeOf(output: NotificationRaiseOutput): TargetOutcome {
  const [result] = output.results
  if (result === undefined) return notStored('no answer')
  if (result.status === 'queued' || result.status === 'duplicate') return { kind: 'settled' }
  if (result.status === 'failed') return notStored(result.error)
  const why = refusalReason(result.reason)
  if (TARGET_GONE.includes(result.reason)) return { kind: 'settled', why }
  if (result.reason === 'rate-limited') {
    const wait = result.retryAfterMs ?? RETRY_UNREAD_MS
    return {
      kind: 'owed',
      why,
      retryMs: Math.min(RETRY_MAX_MS, Math.max(MINUTE_MS, wait)),
    }
  }
  return { kind: 'owed', why, retryMs: RETRY_MAX_MS }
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

  /** What this window waits for since an earlier try; `null` also after a restart of the hub. */
  private waitOf(ruleId: string, windowEndMs: number): Waiting | null {
    const wait = this.waiting.get(ruleId)
    return wait?.windowEndMs === windowEndMs ? wait : null
  }

  /** Leaves the window owed; said only when it is new or changed. `without`: absent = as it was. */
  private owe(digest: DueDigest, why: string, retryMs: number, without?: Without): void {
    const { rule, window } = digest
    const known = this.waitOf(rule.id, window.endMs)
    const { owed, leftOut } = without ?? known ?? { owed: [], leftOut: [] }
    this.waiting.set(rule.id, {
      windowEndMs: window.endMs,
      untilMs: this.deps.now() + retryMs,
      why,
      owed,
      leftOut,
    })
    if (known !== null && known.why === why && sameMisses(known.owed, owed)) return
    this.deps.logger.warn('calendar digest not sent yet; it stays owed', {
      meta: { ruleId: rule.id, windowEndMs: window.endMs, why, owed },
    })
  }

  /** Who did not get a window that is given up, each with its own reason. */
  private missedOf(rule: DigestRule, progress: DigestProgress): readonly DestinationMiss[] {
    const parsed = DigestConfigSchema.safeParse(rule.config)
    const chosen = parsed.success ? [...new Set(parsed.data.targetIds)] : []
    const wait = this.waitOf(rule.id, progress.windowEndMs)
    const known = wait === null ? [] : [...wait.owed, ...wait.leftOut]
    return chosen
      .filter((id) => !progress.settledTargetIds.includes(id))
      .map(
        (targetId) =>
          known.find((miss) => miss.targetId === targetId) ?? {
            targetId,
            reason: 'not-known',
            detail: wait?.why ?? NOT_KEPT,
          },
      )
  }

  /** Closes a window that was tried, never completed and is now too old to send. */
  private async giveUpExpired(rule: DigestRule): Promise<void> {
    const { progress } = rule
    if (!rule.enabled || progress === undefined) return
    if (progress.windowEndMs <= (rule.generatedAt ?? 0)) return
    if (this.deps.now() - progress.windowEndMs <= DIGEST_LOOKBACK_MS) return
    this.deps.logger.warn('calendar digest given up: too late to send it', {
      meta: {
        ruleId: rule.id,
        windowEndMs: progress.windowEndMs,
        missed: this.missedOf(rule, progress),
      },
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
        meta: {
          ruleId: rule.id,
          windowEndMs: known.windowEndMs,
          missed: this.missedOf(rule, known),
          newer: window.endMs,
        },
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

  /**
   * Closes a window with nothing (more) to send. A destination an earlier try left owed never gets
   * it now, and is named. One that only waited for the calendars to be read missed nothing.
   */
  private async close(digest: DueDigest, why: string, extra: Record<string, unknown> = {}) {
    const { rule, window } = digest
    const tried = rule.progress?.windowEndMs === window.endMs ? rule.progress : null
    const wait = this.waitOf(rule.id, window.endMs)
    const wasOwed = tried !== null && (wait === null || wait.owed.length > 0)
    const missed = wasOwed ? this.missedOf(rule, tried) : []
    if (missed.length === 0) {
      await this.finish(digest, `not sent: ${why}`, extra)
      return
    }
    this.deps.logger.warn(`calendar digest given up: ${why}`, {
      meta: { ruleId: rule.id, windowEndMs: window.endMs, ...extra, missed },
    })
    await this.finish(digest, 'closed')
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
      await this.close(digest, NO_ACCESS[access], { ownerUserId: rule.ownerUserId })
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
      await this.close(digest, 'nothing planned')
      return
    }
    await this.handOver(digest, progress.settled, events, now)
  }

  private async handOver(
    digest: DueDigest,
    settled: readonly string[],
    events: readonly CalendarEvent[],
    now: number,
  ): Promise<void> {
    const { deps } = this
    const { rule, config, window } = digest
    const wait = this.waitOf(rule.id, window.endMs)
    const meta = { ruleId: rule.id, windowEndMs: window.endMs }
    const left = [...new Set(config.targetIds)].filter((id) => !settled.includes(id))
    const usable = await usableDestinations(
      {
        targets: deps.targets,
        // Read again: the people of this pass were read before the calendars were.
        isAdmin: async (userId) =>
          (await deps.people()).some((person) => person.id === userId && person.isAdmin),
      },
      rule.ownerUserId,
      left,
    )
    logLeftOut(deps.logger, 'calendar digest', meta, usable.leftOut, wait?.leftOut ?? [])
    const wordsIn = (locale: Locale): DigestWords =>
      digestWords(locale, events, now, config.horizonDays)
    const colorOf = await deps.colorsOf(rule.ownerUserId)
    const message: DigestMessage = {
      ...wordsIn(DEFAULT_LOCALE),
      translations: Object.fromEntries(
        SUPPORTED_LOCALES.map((locale) => {
          const blocks = digestBlocks(locale, events, now, colorOf)
          return [locale, { ...wordsIn(locale), ...(blocks === undefined ? {} : { blocks }) }]
        }),
      ),
    }
    const owed: DestinationMiss[] = [...usable.unchecked]
    let retryMs = owed.length > 0 ? RETRY_UNSEEN_TARGET_MS : RETRY_MAX_MS
    let handedOver = 0
    for (const targetId of usable.ready) {
      // The rule as it is NOW: edited, switched off or deleted while the calendars were read, it
      // is looked at again from the start on the next pass.
      const current = await deps.store.get(rule.id)
      if (current === null || !current.enabled || current.rev !== rule.rev) {
        deps.logger.info('calendar digest changed while it was prepared; looked at again', { meta })
        return
      }
      const outcome = await this.raise(digest, targetId, message)
      if (outcome.kind === 'owed') {
        const { why: reason, detail } = outcome
        owed.push({ targetId, reason, ...(detail === undefined ? {} : { detail }) })
        retryMs = Math.min(retryMs, outcome.retryMs)
        continue
      }
      if (outcome.why === undefined) {
        handedOver += 1
        if (wait?.owed.some((miss) => miss.targetId === targetId) === true) {
          deps.logger.info('calendar digest handed over to a destination it was owed to', {
            meta: { ...meta, targetId },
          })
        }
      } else {
        deps.logger.warn('calendar digest: a chosen destination cannot be used', {
          meta: { ...meta, targetId, reason: outcome.why },
        })
      }
      await this.settleTarget(digest, targetId, outcome.why === undefined)
    }
    if (owed.length > 0) {
      this.owe(digest, DESTINATIONS_OWED, retryMs, { owed, leftOut: usable.leftOut })
      return
    }
    await this.finish(digest, 'handed over', { events: events.length, targets: handedOver })
  }

  private async raise(
    digest: DueDigest,
    targetId: string,
    message: DigestMessage,
  ): Promise<TargetOutcome> {
    const { rule, config, window } = digest
    try {
      return outcomeOf(
        await raiseDrawn(
          this.deps.raise,
          {
            occurrenceKey: digestOccurrenceKey(rule.id, window.endMs),
            recipients: [{ kind: 'target', targetId }],
            ...message,
            // The body is the list in words: a phone that draws the list shows its first events.
            bodyRepeatsContent: true,
            category: 'home',
            priority: config.priority,
            notAfter: window.endMs + DIGEST_LOOKBACK_MS,
          },
          (refusal) =>
            this.deps.logger.warn('calendar digest sent without its drawing', {
              meta: { ruleId: rule.id, windowEndMs: window.endMs, targetId, refusal },
            }),
        ),
      )
    } catch (err: unknown) {
      return notStored(messageOf(err))
    }
  }
}
