/**
 * "Tomorrow's releases" and "Releases of the week" (planning#1661): one message per rule and window,
 * from the calendar of Media as the owner of the rule sees it. When one is due, that it leaves once
 * per target and what happens when it cannot is the shared engine's (D1291, `TimedSummaryEngine`).
 *
 * The follow list is the household's. A person gets what the calendar shows THEM, without the titles
 * they said they are never told about.
 */
import {
  type IScopedLogger,
  type Locale,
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
import type { FollowService, HeldCalendar, SeesTitle } from '../../follow-service.js'
import type { MediaPerson } from '../people.js'
import { titleKeyOf } from '../title-key.js'
import { type ReleaseConfig, sendTimeOf } from './record-kinds.js'
import { releaseSubjectId } from './release-audience.js'
import type { ReleasePosters } from './release-posters.js'
import type { ReleaseRule, ReleaseRuleStore } from './release-store.js'
import { groupReleases, type ReleaseGroup, releaseWords } from './release-text.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const TICK_MS = MINUTE_MS
const LOOKBACK_MS = 36 * HOUR_MS
const RETRY_UNCHECKED_MS = 5 * MINUTE_MS
const DAYS_OF_WEEK = 7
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

export interface ReleaseMessage extends TimedSummaryRaiseMessage {
  readonly subject: NotificationRaiseSubject
}

type BuildInput = TimedSummaryBuildInput<ReleaseRule, ReleaseConfig, MediaPerson>
type Delivery = TimedSummaryDelivery<ReleaseRule, ReleaseConfig, ReleaseMessage>

export interface ReleaseProducerDeps {
  readonly store: Pick<ReleaseRuleStore, 'list' | 'get' | 'note'>
  readonly follows: Pick<FollowService, 'heldCalendar'>
  /** What that person may see. A throw: could not be read. */
  readonly seesOf: (userId: string) => Promise<SeesTitle>
  /** The titles that person is never told about, by `titleKeyOf`. A throw: could not be read. */
  readonly stoppedBy: (userId: string) => Promise<readonly string[]>
  /** Everybody and their access NOW. A throw: could not be read. */
  readonly people: () => Promise<readonly MediaPerson[]>
  readonly targets: () => Promise<NotificationTargetsRead>
  readonly door: NotificationSendDoor
  readonly posters: Pick<ReleasePosters, 'of' | 'tidy'>
  readonly language: () => Locale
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
  private readonly engine: TimedSummaryEngine<
    ReleaseRule,
    ReleaseConfig,
    ReleaseMessage,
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
    try {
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

  private async build(input: BuildInput): Promise<TimedSummaryContent<ReleaseMessage>> {
    const { rule, window, nowMs } = input
    const today = dayOf(nowMs)
    const from = addDays(dayOf(window.endMs), 1)
    if (rule.kind === 'tomorrow' && today >= from) {
      return { kind: 'nothing', why: 'the day it is about has already begun' }
    }
    // A late week leaves out the days that are over.
    const range = {
      from: today > from ? today : from,
      to: rule.kind === 'tomorrow' ? from : addDays(from, DAYS_OF_WEEK - 1),
    }
    const sees = await this.deps.seesOf(rule.ownerUserId)
    const stopped = new Set(await this.deps.stoppedBy(rule.ownerUserId))
    const releases = await (await this.calendarOfPass()).releases(range, sees)
    const wanted = releases.filter(
      ({ title }) => !stopped.has(titleKeyOf(title.kind, title.tmdbId)),
    )
    const left = releases.length - wanted.length
    if (wanted.length === 0) {
      const why = left === 0 ? 'nothing comes out' : 'only titles its owner stopped come out'
      return { kind: 'nothing', why }
    }
    const groups = groupReleases(wanted)
    const message = await this.messageOf(input, groups)
    return { kind: 'message', message, facts: { releases: groups.length, stopped: left } }
  }

  private async messageOf(
    { rule, window }: BuildInput,
    groups: readonly ReleaseGroup[],
  ): Promise<ReleaseMessage> {
    const wordsIn = (locale: Locale) => releaseWords(locale, rule.kind, groups)
    const ids = [...new Set(groups.map(({ title }) => releaseSubjectId(title)))]
    const [only, ...others] = groups
    const posterId =
      only === undefined || others.length > 0 || only.libraryItemId === null
        ? null
        : await this.deps.posters.of({
            id: `${rule.id}:${String(window.endMs)}`,
            ownerUserId: rule.ownerUserId,
            subjectId: releaseSubjectId(only.title),
            libraryItemId: only.libraryItemId,
          })
    return {
      ...wordsIn(this.deps.language()),
      translations: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, wordsIn(l)])),
      category: 'media',
      open: OPEN_MEDIA,
      // The titles that are named are the first ones; past the limit they are only a number.
      subject: { ids: ids.slice(0, NOTIFICATION_RAISE_MAX_SUBJECT_IDS) },
      ...(posterId === null ? {} : { media: [{ artifactId: posterId, mediaType: 'image' }] }),
    }
  }

  private async send(delivery: Delivery): Promise<TimedSummarySendOutcome> {
    const { rule, window, message } = delivery
    const barred = await this.recipientBarred(delivery)
    if (barred !== null) return barred
    const notAfter =
      rule.kind === 'tomorrow'
        ? Math.min(delivery.notAfter, dayStartMs(addDays(dayOf(window.endMs), 1)))
        : delivery.notAfter
    return raiseTimedSummary(
      (input) => this.raise(input, message.subject, delivery),
      { ...delivery, notAfter },
      () => undefined,
    )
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
    const ownerUserId = targets.find(({ id }) => id === targetId)?.ownerUserId
    if (ownerUserId === undefined || ownerUserId === rule.ownerUserId) return null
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
    subject: NotificationRaiseSubject,
    { rule, window, targetId }: Delivery,
  ): Promise<NotificationRaiseOutput> {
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
