/**
 * "Tomorrow's releases", "Releases of the week", the news of the releases, the reminder of what was left
 * waiting, and for administrators what is out but missing and the problems of the library
 * (planning#1661): one message per rule and window, made for the owner of the rule. When one
 * is due, that it leaves once per target and what happens when it cannot is the shared engine's
 * (D1291, `TimedSummaryEngine`); what it says is `release-content.ts`.
 */
import {
  type IScopedLogger,
  keepInFrontField,
  keepInFrontMinOf,
  NOTIFICATION_RAISE_MAX_SUBJECT_IDS,
  type NotificationRaiseInput,
  type NotificationRaiseOutput,
  type NotificationRaiseSubject,
  type NotificationSendDoor,
  type NotificationTargetsRead,
  raiseAboutSubject,
  raiseTimedSummary,
  SUPPORTED_LOCALES,
  type TimedSummaryAccess,
  type TimedSummaryBuildInput,
  type TimedSummaryContent,
  type TimedSummaryDelivery,
  TimedSummaryEngine,
  type TimedSummaryPlanRead,
  type TimedSummaryRaiseMessage,
  type TimedSummarySendOutcome,
} from '@dominevo/types'
import { addDays, dayOf, dayStartMs } from '../../calendar-day.js'
import type { FollowService, HeldCalendar } from '../../follow-service.js'
import type { LibraryHealth, LibraryHealthReader } from '../../library-health.js'
import { isAdministrator, type MediaPerson } from '../people.js'
import { isAdminKind, type ReleaseConfig, sendTimeOf } from './record-kinds.js'
import {
  releaseContent,
  type ReleaseContentDeps,
  type ReleaseMessageContent,
  type ReleaseTold,
} from './release-content.js'
import { kindIdOf } from './release-kinds.js'
import type { ReleasePosters } from './release-posters.js'
import type { ReleaseRule, ReleaseRuleStore } from './release-store.js'
import type { ReleaseWatch } from './release-watch.js'
import type { RemindedTitles } from './reminded-titles.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const TICK_MS = MINUTE_MS
const LOOKBACK_MS = 36 * HOUR_MS
const RETRY_UNCHECKED_MS = 5 * MINUTE_MS
/** The start of every occurrence key: with another one, a message half sent would leave twice. */
const KEY_PREFIX = 'rel:v1'
/** The Media app itself: it has no page for one day of its calendar. */
const OPEN_MEDIA = { app: 'media', target: 'home:media' } as const

const NO_ACCESS = {
  gone: 'its owner no longer exists',
  disabled: 'its owner is disabled',
  'not-allowed': 'its owner may not use Media',
} as const
const POSTER_REFUSALS: readonly string[] = [
  'media-unavailable',
  'media-not-yours',
  'media-not-readable',
]

export interface ReleaseMessage {
  /** The phones it is for; `null`: all of the rule. */
  readonly targetIds: readonly string[] | null
  readonly words: TimedSummaryRaiseMessage
  /** `null`: it names no title. */
  readonly subject: NotificationRaiseSubject | null
  readonly told: ReleaseTold | null
}

type BuildInput = TimedSummaryBuildInput<ReleaseRule, ReleaseConfig, MediaPerson>
type Delivery = TimedSummaryDelivery<ReleaseRule, ReleaseConfig, readonly ReleaseMessage[]>

export interface ReleaseProducerDeps extends ReleaseContentDeps {
  readonly store: Pick<
    ReleaseRuleStore,
    | 'list'
    | 'get'
    | 'of'
    | 'note'
    | 'noteUntil'
    | 'noteProblems'
    | 'moveOn'
    | 'noteLook'
    | 'noteMissingLook'
  >
  readonly follows: Pick<FollowService, 'heldCalendar'>
  readonly watch: Pick<ReleaseWatch, 'observe' | 'changesOf' | 'seasonChangesOf'>
  readonly health: Pick<LibraryHealthReader, 'read'>
  readonly reminded: Pick<RemindedTitles, 'before' | 'note'>
  /** Everybody and their access NOW. A throw: could not be read. */
  readonly people: () => Promise<readonly MediaPerson[]>
  readonly targets: () => Promise<NotificationTargetsRead>
  readonly door: NotificationSendDoor
  readonly posters: Pick<ReleasePosters, 'of' | 'tidy'>
  readonly logger: IScopedLogger
  readonly now: () => number
}

function planOf({ kind, config }: ReleaseRule): TimedSummaryPlanRead<ReleaseConfig> {
  const { schedule, targetIds } = config
  const fields = [
    ...(typeof sendTimeOf(kind, config) === 'string' ? ['schedule'] : []),
    ...(targetIds.length === 0 ? ['targetIds'] : []),
  ]
  return fields.length > 0
    ? { ok: false, fields }
    : { ok: true, plan: { config, schedule, targetIds } }
}

function accessOf(person: MediaPerson | undefined): TimedSummaryAccess {
  const access = person?.access ?? 'gone'
  if (access === 'allowed') return { kind: 'allowed' }
  return access === 'unknown'
    ? { kind: 'unknown', why: 'the access of its owner cannot be read' }
    : { kind: 'refused', why: NO_ACCESS[access] }
}

export class ReleaseProducer {
  private timer: ReturnType<typeof setInterval> | null = null
  private calendar: Promise<HeldCalendar> | null = null
  private health: Promise<LibraryHealth> | null = null
  private readonly engine: TimedSummaryEngine<
    ReleaseRule,
    ReleaseConfig,
    readonly ReleaseMessage[],
    MediaPerson
  >

  constructor(private readonly deps: ReleaseProducerDeps) {
    const { store, people, targets, logger, now } = deps
    this.engine = new TimedSummaryEngine({
      name: 'release notification',
      keyPrefix: KEY_PREFIX,
      lookbackMs: LOOKBACK_MS,
      floorMs: (rule) => rule.readySince,
      store: {
        list: () => store.list(),
        get: (id) => store.get(id),
        note: (id, change) => store.note(id, change),
      },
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
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** One pass over every rule. Never overlaps itself, never throws. */
  async tick(): Promise<void> {
    this.calendar = null
    this.health = null
    try {
      await this.deps.watch.observe()
      await this.engine.tick()
    } finally {
      this.calendar = null
    }
    await this.deps.posters.tidy()
  }

  /** One read for everybody who is due in the same pass; a failed one is asked again on the next. */
  private calendarOfPass(): Promise<HeldCalendar> {
    this.calendar ??= this.deps.follows.heldCalendar()
    return this.calendar
  }

  private healthOfPass(): Promise<LibraryHealth> {
    this.health ??= this.deps.health.read()
    return this.health
  }

  private async build(input: BuildInput): Promise<TimedSummaryContent<readonly ReleaseMessage[]>> {
    const { rule, window, nowMs, firstTriedMs } = input
    if (isAdminKind(rule.kind) && !isAdministrator(input.recipient)) {
      return { kind: 'nothing', why: 'its owner is not an administrator any more' }
    }
    const content = await releaseContent(this.deps, {
      rule,
      windowEndMs: window.endMs,
      nowMs,
      firstTriedMs,
      calendar: () => this.calendarOfPass(),
      health: () => this.healthOfPass(),
    })
    if (content.kind !== 'messages') return content
    const message: ReleaseMessage[] = []
    for (const one of content.messages) message.push(await this.messageOf(input, one))
    return { kind: 'message', message, facts: content.facts }
  }

  private async messageOf(
    { rule, window }: BuildInput,
    { targetIds, after, wordsIn, subjectIds, pictured, told }: ReleaseMessageContent,
  ): Promise<ReleaseMessage> {
    const posterId =
      pictured === null
        ? null
        : await this.deps.posters.of({
            id: `${rule.id}:${String(window.endMs)}${after === null ? '' : `:${String(after)}`}`,
            ownerUserId: rule.ownerUserId,
            ...pictured,
          })
    return {
      targetIds,
      words: {
        ...wordsIn(this.deps.language()),
        translations: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, wordsIn(l)])),
        category: 'media',
        ...keepInFrontField(keepInFrontMinOf(kindIdOf(rule.kind), rule.delivery?.keepInFrontMin)),
        open: OPEN_MEDIA,
        ...(posterId === null ? {} : { media: [{ artifactId: posterId, mediaType: 'image' }] }),
      },
      // The titles that are named are the first ones; past the limit they are only a number.
      subject:
        subjectIds.length === 0
          ? null
          : { ids: [...new Set(subjectIds)].slice(0, NOTIFICATION_RAISE_MAX_SUBJECT_IDS) },
      told,
    }
  }

  private async send(delivery: Delivery): Promise<TimedSummarySendOutcome> {
    const { rule, window, targetId } = delivery
    const message = delivery.message.find(
      ({ targetIds }) => targetIds === null || targetIds.includes(targetId),
    )
    if (message === undefined) {
      this.deps.logger.info('release notification: nothing new for this phone', {
        meta: { ruleId: rule.id, windowEndMs: window.endMs, targetId },
      })
      return { kind: 'settled' }
    }
    const barred = await this.recipientBarred(delivery)
    if (barred !== null) return barred
    const notAfter =
      rule.kind === 'tomorrow'
        ? Math.min(delivery.notAfter, dayStartMs(addDays(dayOf(window.endMs), 1)))
        : delivery.notAfter
    const outcome = await raiseTimedSummary(
      (input) => this.raise(input, message.subject, delivery),
      { ...delivery, message: message.words, notAfter },
      () => undefined,
    )
    const taken = outcome.kind === 'settled' && outcome.why === undefined
    if (taken && message.told !== null) await this.remember(delivery, message.told)
    return outcome
  }

  private remember({ rule, window, targetId }: Delivery, told: ReleaseTold): Promise<void> {
    const { store, reminded } = this.deps
    if (told.kind === 'until') return store.noteUntil(rule.id, targetId, told.until)
    if (told.kind === 'problems') return store.noteProblems(rule.id, targetId, told.note)
    return reminded.note(rule.ownerUserId, window.endMs, told.keys)
  }

  /**
   * An administrator may name another person's phone: its owner must be able to use Media too. Which
   * TITLES they may see is asked by the notification centre, by the subject.
   */
  private async recipientBarred({
    rule,
    targetId,
  }: Delivery): Promise<TimedSummarySendOutcome | null> {
    const { targets } = await this.deps.targets()
    const target = targets.find(({ id }) => id === targetId)
    // Not there any more, or not read: whose it is is not known.
    if (target === undefined) return { kind: 'owed', why: 'not-seen', retryMs: RETRY_UNCHECKED_MS }
    const { ownerUserId } = target
    if (isAdminKind(rule.kind)) {
      const people = await this.deps.people()
      const allowed = [rule.ownerUserId, ownerUserId ?? rule.ownerUserId].every((userId) =>
        isAdministrator(people.find(({ id }) => id === userId)),
      )
      return allowed ? null : { kind: 'settled', why: 'not-allowed' }
    }
    // One that belongs to nobody is shared, and was chosen on purpose.
    if (ownerUserId === undefined || ownerUserId === rule.ownerUserId) return null
    // What a person watches never goes to the phone of another, whoever chose it.
    if (rule.kind === 'unwatched') return { kind: 'settled', why: 'not-allowed' }
    const people = await this.deps.people()
    const access = people.find(({ id }) => id === ownerUserId)?.access ?? 'gone'
    if (access === 'allowed') return null
    return access === 'unknown'
      ? { kind: 'owed', why: 'owner-not-checked', retryMs: RETRY_UNCHECKED_MS }
      : { kind: 'settled', why: 'not-allowed' }
  }

  /** A poster the centre refuses is left out, never the message. */
  private async raise(
    input: NotificationRaiseInput,
    subject: NotificationRaiseSubject | null,
    { rule, window, targetId }: Delivery,
  ): Promise<NotificationRaiseOutput> {
    if (subject === null) return this.deps.door.raise.mutate(input)
    const answer = await raiseAboutSubject(this.deps.door, { ...input, subject })
    const [result] = answer.results
    if (
      input.media === undefined ||
      result?.status !== 'refused' ||
      !POSTER_REFUSALS.includes(result.reason)
    ) {
      return answer
    }
    this.deps.logger.info('release notification sent without its poster', {
      meta: { ruleId: rule.id, windowEndMs: window.endMs, targetId, reason: result.reason },
    })
    const { media: _media, ...words } = input
    return raiseAboutSubject(this.deps.door, { ...words, subject })
  }
}
