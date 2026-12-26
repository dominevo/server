/**
 * Tells people that something they follow is ready (planning#1597).
 *
 * Each due occurrence is raised once per target, and what is done is stored per target, so a restart
 * in the middle goes on where it stopped. What cannot be known or stored now (a rule's owner, a
 * target whose addon does not run, the send door, a rate limit) stays owed and is tried again for a
 * day; giving up names who missed it. Every reason is logged when it is new, not at every try.
 *
 * The occurrence key names the title and what arrived, never the rule, so the send door drops a
 * second raise of the same thing to the same target.
 *
 * The log names an occurrence by its random row id, and a file that has none yet by its kind only: a
 * library id can be a hash of the title.
 */
import {
  type IScopedLogger,
  keepInFrontField,
  keepInFrontMinOf,
  type Locale,
  type NotificationRaiseAboutInput,
  type NotificationRaiseChoice,
  type NotificationRaiseInput,
  type NotificationRaiseOutput,
  type NotificationRaiseResult,
  type NotificationTargetsRead,
} from '@dominevo/types'
import type { FollowedSubject, NotFollowed } from '../follow-service.js'
import type { ItemRow } from '../rows.js'
import type { AppearedFile } from '../scanner.js'
import { STOP_SERIES_CHOICE_ID } from './answers.js'
import type { Arrival, ReadyArrivals } from './arrivals.js'
import { type Destination, destinationsOf, rulesFor } from './destinations.js'
import { partsOf } from './library-title.js'
import { GONE, type Occurrence, type ReadyOccurrences } from './occurrences.js'
import type { MediaPerson } from './people.js'
import type { ReadyPosters } from './posters.js'
import { type ReadyMessage, type ReadyTitle, readyMessage } from './ready-message.js'
import { PERSONAL_KIND_ID } from './rule-kinds.js'
import type { ReadyRuleStore, StoredRule } from './rule-store.js'
import { notifyText } from './texts.js'
import { episodePart, MOVIE_PART, occurrenceKeyOf } from './title-key.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
export const READY_TICK_MS: number = 15_000
/** How long a target stays owed, and a new file is asked about. */
export const READY_GIVE_UP_MS: number = DAY_MS
export const POSTER_KEEP_MS: number = 7 * DAY_MS
const RETRY_MS = 2 * MINUTE_MS
const RETRY_MAX_MS = HOUR_MS
/** How often who may read the posters is asked without being told of a change. */
export const POSTER_JUDGE_MS: number = 10 * MINUTE_MS
/** How often a title without a TMDB match is looked at again. */
const UNMATCHED_RETRY_MS = 10 * MINUTE_MS
const LOGGED_MAX = 1_000

/** A target that several rules name gets one message: the longest of what they ask for. */
function keptInFrontMin(rules: readonly StoredRule[], ruleIds: readonly string[]): number {
  return Math.max(
    0,
    ...rules
      .filter(({ id }) => ruleIds.includes(id))
      .map(({ delivery }) => keepInFrontMinOf(PERSONAL_KIND_ID, delivery?.keepInFrontMin)),
  )
}

export interface ReadySenderDeps {
  readonly arrivals: ReadyArrivals
  readonly occurrences: ReadyOccurrences
  readonly rules: Pick<ReadyRuleStore, 'list' | 'noteSent'>
  readonly posters: Pick<ReadyPosters, 'file' | 'release'>
  readonly subjectOf: (file: AppearedFile) => Promise<FollowedSubject | NotFollowed>
  /** The stored item NOW: its TMDB match may come after its file. */
  readonly itemOf: (id: string) => Promise<ItemRow | undefined>
  /** What the library holds NOW of what arrived; `null` when none of it is there any more. */
  readonly readTitle: (occurrence: Occurrence) => Promise<ReadyTitle | null>
  /**
   * Those of `userIds` who may see EVERY one of `ids`, and those nobody could judge: they are neither
   * given a picture nor taken off one. A throw: nobody could be judged.
   */
  readonly audienceOf: (
    ids: readonly string[],
    userIds: readonly string[],
  ) => Promise<{ readonly seen: readonly string[]; readonly unread: readonly string[] }>
  /** Changes when what somebody may see was changed. */
  readonly accessVersion: () => string
  /** Everybody and their access NOW. A throw: could not be read. */
  readonly people: () => Promise<readonly MediaPerson[]>
  readonly targets: () => Promise<NotificationTargetsRead>
  /** A centre that does not check the subject answers `failed`, and nothing left: it stays owed. */
  readonly raise: (input: NotificationRaiseAboutInput) => Promise<NotificationRaiseOutput>
  readonly language: () => Locale
  /** The quiet window of a series, in minutes: the setting the `ready` event uses too. */
  readonly windowMin: () => number
  readonly logger: IScopedLogger
  readonly now: () => number
}

interface Audience {
  readonly seen: ReadonlySet<string>
  /** May not: hidden from them, or they may not use Media. Who could not be judged is in neither. */
  readonly barred: ReadonlySet<string>
  /** Every person of the hub may see it: what a target that belongs to nobody needs. */
  readonly everyone: boolean
  readonly someoneBarred: boolean
  /** Somebody could not be judged: ask again soon. */
  readonly partial: boolean
}

type Outcome =
  | { readonly kind: 'sent' }
  | { readonly kind: 'refused'; readonly why: string }
  | {
      readonly kind: 'owed'
      readonly why: string
      readonly retryMs: number
      readonly detail?: string
    }

/** Refusals no later try can change. */
const FINAL: readonly string[] = [
  'unknown-target',
  'target-disabled',
  'too-late',
  'bad-open',
  'bad-choices',
  'content-refused',
]
const POSTER_REFUSALS: readonly string[] = [
  'media-unavailable',
  'media-not-yours',
  'media-not-readable',
]

function outcomeOf(result: NotificationRaiseResult | undefined): Outcome {
  if (result === undefined) return { kind: 'owed', why: 'no-answer', retryMs: RETRY_MS }
  if (result.status === 'queued' || result.status === 'duplicate') return { kind: 'sent' }
  if (result.status === 'failed') {
    return { kind: 'owed', why: 'not-raised', retryMs: RETRY_MS, detail: result.error }
  }
  if (FINAL.includes(result.reason)) return { kind: 'refused', why: result.reason }
  const wait = result.retryAfterMs ?? RETRY_MS
  return {
    kind: 'owed',
    why: result.reason,
    retryMs: Math.min(RETRY_MAX_MS, Math.max(MINUTE_MS, wait)),
  }
}

export class ReadySender {
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private logged = new Set<string>()
  private nextReleaseAt = 0
  private nextJudgeAt = 0
  private judgedVersion: string | null = null

  constructor(private readonly deps: ReadySenderDeps) {}

  start(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => void this.tick(), READY_TICK_MS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** Files a scan is about to store: written down first, looked at when the scan is done with them. */
  expect(files: readonly AppearedFile[]): Promise<void> {
    return this.deps.arrivals.expect(files)
  }

  /** New files, written down for the next pass. Never throws into the scan. */
  note(files: readonly AppearedFile[]): Promise<void> {
    return this.deps.arrivals.add(files)
  }

  private async lookAtArrivals(): Promise<void> {
    for (const arrival of await this.deps.arrivals.due()) {
      const { kind } = arrival.file
      try {
        if (await this.noteArrival(arrival)) await this.deps.arrivals.done(arrival.id)
        else await this.waitForMatch(arrival)
      } catch (error: unknown) {
        const now = this.deps.now()
        const meta = { kind, error: String(error) }
        if (now - arrival.appearedAt >= READY_GIVE_UP_MS) {
          this.deps.logger.error('ready notification given up: the new file could not be read', {
            meta,
          })
          await this.deps.arrivals.done(arrival.id)
          continue
        }
        this.logOnce(
          `arrival:${arrival.id}`,
          'warn',
          'ready notification: a new file is asked about again',
          meta,
        )
        await this.deps.arrivals.retryAt(arrival.id, now + RETRY_MS)
      }
    }
  }

  /** A title TMDB has not matched cannot be told from one nobody follows: asked again for a day. */
  private async waitForMatch({ id, appearedAt, file }: Arrival): Promise<void> {
    const now = this.deps.now()
    const over = now - appearedAt >= READY_GIVE_UP_MS
    this.logOnce(
      `match:${id}:${String(over)}`,
      'info',
      over
        ? 'ready notification given up: no TMDB match in a day'
        : 'ready notification waits: the title has no TMDB match yet',
      { kind: file.kind },
    )
    if (over) await this.deps.arrivals.done(id)
    else await this.deps.arrivals.retryAt(id, now + UNMATCHED_RETRY_MS)
  }

  /**
   * `false`: nobody can say yet whether it is followed. What is not followed is logged by the `ready`
   * event. A throw: ask again.
   */
  private async noteArrival({ id, appearedAt, file }: Arrival): Promise<boolean> {
    const { logger, occurrences } = this.deps
    const meta = { kind: file.kind }
    const titleId = file.kind === 'movie' ? id : file.parentId
    // Read before the question: a match that lands in between is then asked about again, not lost.
    const title = titleId === null ? undefined : await this.deps.itemOf(titleId)
    const matched = file.kind === 'movie' ? title?.tmdbId : undefined
    const subject = await this.deps.subjectOf({
      id,
      ...file,
      tmdbId: file.tmdbId ?? matched ?? null,
    })
    if (!subject.followed) return title === undefined || title.tmdbId !== null
    const { seasonNumber: season, episodeNumber: episode } = file
    if (subject.kind === 'series' && (season === null || episode === null)) {
      logger.info('ready notification not sent: the file has no season or episode number', { meta })
      return true
    }
    const part =
      season === null || episode === null || subject.kind === 'movie'
        ? MOVIE_PART
        : episodePart(season, episode)
    const windowMs = this.deps.windowMin() * MINUTE_MS
    const noted = await occurrences.note(
      subject,
      { id, part },
      appearedAt,
      windowMs,
      file.heldBefore,
    )
    if (noted === 'already-announced') {
      logger.info('ready notification not repeated: already announced', { meta })
    } else if (noted === 'held-before') {
      logger.info(
        'ready notification not sent: the library already held it, this is another file',
        { meta },
      )
    }
    return true
  }

  /** One pass over what is due. Never overlaps itself, never throws. */
  async tick(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      await this.judgePosters()
      await this.lookAtArrivals()
      for (const occurrence of await this.deps.occurrences.takeDue()) {
        try {
          await this.send(occurrence)
        } catch (error: unknown) {
          await this.owe(occurrence, ['failed'], RETRY_MS, String(error))
        }
      }
      await this.releasePosters()
      this.logged.delete('pass')
    } catch (error: unknown) {
      this.logOnce('pass', 'warn', 'ready notifications not sent this pass; they stay owed', {
        error: String(error),
      })
    } finally {
      this.running = false
    }
  }

  private async send(occurrence: Occurrence): Promise<void> {
    const { deps } = this
    const { titleKey } = occurrence
    const { rules, unreadable } = await deps.rules.list()
    for (const { id } of unreadable) {
      this.logOnce(`rule:${id}`, 'warn', 'ready notifications: a stored rule cannot be read', {
        ruleId: id,
      })
    }
    if (rulesFor(rules, titleKey).length === 0) return this.finish(occurrence, 'no-rule')
    const [people, targets] = await Promise.all([deps.people(), deps.targets()])
    const { ready, unchecked, leftOut } = destinationsOf({ rules, titleKey, people, targets })
    for (const miss of leftOut) {
      this.logOnce(
        `${occurrence.id}:${miss.ruleId}:${miss.targetId ?? ''}:${miss.reason}`,
        'info',
        'ready notification: not sent there',
        { occurrenceId: occurrence.id, ...miss },
      )
    }
    const owedTo = ready.filter(({ targetId }) => !occurrence.settledTargetIds.includes(targetId))
    if (owedTo.length === 0) {
      return unchecked.length === 0
        ? this.finish(occurrence, occurrence.settledTargetIds.length > 0 ? 'sent' : 'nobody')
        : this.owe(
            occurrence,
            unchecked.map((miss) => miss.reason),
            RETRY_MS,
          )
    }
    const title = await deps.readTitle(occurrence)
    if (title === null) {
      // Whoever was told is not told again when it returns, so the others stay owed under this key.
      return occurrence.settledTargetIds.length === 0
        ? this.finish(occurrence, GONE)
        : this.owe(occurrence, [...unchecked.map((miss) => miss.reason), 'title-away'], RETRY_MS)
    }
    const message = readyMessage(title, deps.language())
    const present = await this.withoutAbsent(occurrence, partsOf(title))
    const audience = await this.audienceOf(present, message.subject.ids, people)
    let current = await this.withoutBarredReaders(present, audience)
    const why: string[] = unchecked.map((miss) => miss.reason)
    let retryMs = RETRY_MS
    let detail: string | undefined
    const noPoster = new Set<string>()
    for (const destination of owedTo) {
      const { targetId, ownerUserId, ruleIds } = destination
      const body = ownerUserId === undefined ? 'shared' : 'owned'
      const reads = ownerUserId === undefined ? audience?.everyone : audience?.seen.has(ownerUserId)
      const poster =
        reads !== true || noPoster.has(body)
          ? { posterId: null, occurrence: current }
          : await this.posterFor(current, title.row.id, destination, owedTo, audience)
      if (reads === true && poster.posterId === null) noPoster.add(body)
      current = poster.occurrence
      const outcome = await this.raiseTo(
        current,
        targetId,
        message,
        poster.posterId,
        keptInFrontMin(rules, ruleIds),
      )
      if (outcome.kind === 'owed') {
        why.push(outcome.why)
        detail = outcome.detail ?? detail
        retryMs = Math.max(retryMs, outcome.retryMs)
        continue
      }
      current = { ...current, settledTargetIds: [...current.settledTargetIds, targetId] }
      await deps.occurrences.write(current)
      if (outcome.kind === 'sent') await this.noteSent(ruleIds)
      else {
        deps.logger.warn('ready notification refused', {
          tags: { occurrenceId: occurrence.id },
          meta: { targetId, reason: outcome.why },
        })
      }
    }
    if (why.length > 0) return this.owe(current, why, retryMs, detail)
    return this.finish(current, 'sent')
  }

  /**
   * An episode that went away before anybody was told is new when it returns. Once somebody was, it
   * stays: it counts as told, and one that returns while a target is still owed is told to that one.
   */
  private async withoutAbsent(
    occurrence: Occurrence,
    present: ReadonlySet<string>,
  ): Promise<Occurrence> {
    if (occurrence.settledTargetIds.length > 0) return occurrence
    const items = occurrence.items.filter(({ part }) => present.has(part))
    if (items.length === occurrence.items.length) return occurrence
    const kept = { ...occurrence, items }
    await this.deps.occurrences.write(kept)
    return kept
  }

  /**
   * Who may be a reader of the picture: who may use Media and see what it is about. The send door
   * judges the words, not what they are attached to. `null`: could not be read, so nobody is added and
   * nobody is taken off.
   */
  private async audienceOf(
    occurrence: Occurrence,
    ids: readonly string[],
    people: readonly MediaPerson[],
  ): Promise<Audience | null> {
    const accessOf = new Map(people.map(({ id, access }) => [id, access]))
    const everybody = [...accessOf.keys()]
    const asked = [
      ...new Set([...everybody, ...occurrence.posters.flatMap(({ readers }) => readers ?? [])]),
    ]
    const unread = (error?: unknown): void =>
      this.logOnce(
        `${occurrence.id}:audience`,
        'warn',
        'ready notification: who may see its poster could not be read; nobody is added',
        { occurrenceId: occurrence.id, ...(error !== undefined ? { error: String(error) } : {}) },
      )
    try {
      // A hub has at least one account: an empty list was not read.
      if (everybody.length === 0) throw new Error('the list of people is empty')
      const answer = await this.deps.audienceOf(ids, asked)
      const maySee = new Set(answer.seen)
      const notRead = new Set(answer.unread)
      const hiddenFrom = (id: string): boolean => !maySee.has(id) && !notRead.has(id)
      const barred = new Set(
        asked.filter((id) => {
          const access = accessOf.get(id) ?? 'gone'
          return hiddenFrom(id) || (access !== 'allowed' && access !== 'unknown')
        }),
      )
      const unjudged = new Set(
        asked.filter(
          (id) => !barred.has(id) && (notRead.has(id) || accessOf.get(id) === 'unknown'),
        ),
      )
      const seen = new Set(asked.filter((id) => !barred.has(id) && !unjudged.has(id)))
      // Who is disabled cannot sign in, so they bar the others only from what is hidden from them.
      const signsIn = everybody.filter((id) => accessOf.get(id) !== 'disabled' || !maySee.has(id))
      if (unjudged.size > 0) unread()
      else this.logged.delete(`${occurrence.id}:audience`)
      return {
        seen,
        barred,
        everyone: signsIn.length > 0 && signsIn.every((id) => seen.has(id)),
        someoneBarred: signsIn.some((id) => hiddenFrom(id) || accessOf.get(id) === 'not-allowed'),
        partial: unjudged.size > 0,
      }
    } catch (error: unknown) {
      unread(error)
      return null
    }
  }

  /** A picture one of whose readers may not see it now is taken back, from all of its readers. */
  private async withoutBarredReaders(
    occurrence: Occurrence,
    audience: Audience | null,
  ): Promise<Occurrence> {
    if (audience === null) return occurrence
    return this.keepPosters(
      occurrence,
      occurrence.posters.filter(({ readers }) =>
        readers === null ? !audience.someoneBarred : !readers.some((id) => audience.barred.has(id)),
      ),
    )
  }

  private async keepPosters(
    occurrence: Occurrence,
    posters: Occurrence['posters'],
  ): Promise<Occurrence> {
    if (posters.length === occurrence.posters.length) return occurrence
    await this.deps.posters.release(occurrence.id, posters)
    await this.deps.occurrences.patch(occurrence.id, { posters })
    return { ...occurrence, posters }
  }

  /**
   * Every poster that is still there is judged again for as long as it is: the hub's store knows its
   * readers, not what they may see. At the start, when what somebody may see was changed, and every
   * `POSTER_JUDGE_MS` for what nobody tells (a new rating, a permission or an account that went). A
   * failed read takes nothing back and is asked again soon. Never throws: the notifications do not
   * wait for it.
   */
  private async judgePosters(): Promise<void> {
    const now = this.deps.now()
    const version = this.deps.accessVersion()
    if (version === this.judgedVersion && now < this.nextJudgeAt) return
    let complete = true
    const failed = (error: unknown): void => {
      complete = false
      this.logOnce('judge', 'warn', 'ready notifications: a poster could not be judged again', {
        error: String(error),
      })
    }
    try {
      const held = await this.deps.occurrences.withPosters(now - POSTER_KEEP_MS - DAY_MS)
      const people = held.length === 0 ? [] : await this.deps.people()
      for (const occurrence of held) {
        try {
          if (!(await this.judgePoster(occurrence, people))) complete = false
        } catch (error: unknown) {
          failed(error)
        }
      }
    } catch (error: unknown) {
      failed(error)
    }
    this.judgedVersion = version
    this.nextJudgeAt = now + (complete ? POSTER_JUDGE_MS : RETRY_MS)
    if (complete) this.logged.delete('judge')
  }

  /** `false`: not everybody could be judged. */
  private async judgePoster(
    occurrence: Occurrence,
    people: readonly MediaPerson[],
  ): Promise<boolean> {
    const title = await this.deps.readTitle(occurrence)
    if (title === null) {
      // Nobody can tell any more whom it is hidden from, and there is nothing left to watch.
      await this.keepPosters(occurrence, [])
      return true
    }
    const { subject } = readyMessage(title, this.deps.language())
    const audience = await this.audienceOf(occurrence, subject.ids, people)
    const { posters } = await this.withoutBarredReaders(occurrence, audience)
    const taken = occurrence.posters.length - posters.length
    if (taken > 0) {
      this.deps.logger.info(
        'ready notification: its poster was taken back, a reader may not see it',
        {
          tags: { occurrenceId: occurrence.id },
          meta: { taken },
        },
      )
    }
    return audience !== null && !audience.partial
  }

  /** One raise to one target. A poster or a drawing the door refuses is left out, not the message. */
  private async raiseTo(
    occurrence: Occurrence,
    targetId: string,
    message: ReadyMessage,
    posterId: string | null,
    keepInFrontMin: number,
  ): Promise<Outcome> {
    const { content, ...words } = message
    const base: NotificationRaiseAboutInput = {
      occurrenceKey: occurrenceKeyOf(occurrence.id),
      recipients: [{ kind: 'target', targetId }],
      category: 'media',
      ...keepInFrontField(keepInFrontMin),
      ...words,
      ...(occurrence.kind === 'series' ? { choices: [this.stopChoice()] } : {}),
    }
    let poster: Pick<NotificationRaiseInput, 'media'> =
      posterId === null ? {} : { media: [{ artifactId: posterId, mediaType: 'image' }] }
    let drawing: Pick<NotificationRaiseInput, 'content'> = { content }
    for (;;) {
      let result: NotificationRaiseResult | undefined
      try {
        const input: NotificationRaiseAboutInput = { ...base, ...poster, ...drawing }
        result = (await this.deps.raise(input)).results[0]
        this.logged.delete('door')
      } catch (error: unknown) {
        this.logOnce('door', 'warn', 'ready notifications: the send door failed', {
          error: String(error),
        })
        return { kind: 'owed', why: 'send-door-failed', retryMs: RETRY_MS }
      }
      if (result?.status !== 'refused') return outcomeOf(result)
      const { reason, contentRefusal } = result
      const without = (what: string): void =>
        this.goesWithout(occurrence, what, contentRefusal?.reason ?? reason)
      if (POSTER_REFUSALS.includes(reason) && poster.media !== undefined) {
        poster = {}
        without('poster')
      } else if (reason === 'content-refused' && drawing.content !== undefined) {
        drawing = {}
        without('drawing')
      } else return outcomeOf(result)
    }
  }

  private goesWithout(occurrence: Occurrence, what: string, reason: string, detail?: string): void {
    this.logOnce(
      `${occurrence.id}:${what}:${reason}`,
      'warn',
      `ready notification goes without its ${what}`,
      { occurrenceId: occurrence.id, reason, ...(detail !== undefined ? { detail } : {}) },
    )
  }

  private stopChoice(): NotificationRaiseChoice {
    const label = notifyText(this.deps.language(), 'stopSeries')
    return { id: STOP_SERIES_CHOICE_ID, label, icon: 'silence' }
  }

  private async noteSent(ruleIds: readonly string[]): Promise<void> {
    for (const ruleId of ruleIds) {
      try {
        await this.deps.rules.noteSent(ruleId)
      } catch (error: unknown) {
        this.deps.logger.warn('ready notifications: when a rule last sent could not be noted', {
          meta: { ruleId, error: String(error) },
        })
      }
    }
  }

  /**
   * The poster this target may read: one body for the people who own a target and may see the title,
   * and one any signed-in person may read, only when some target belongs to nobody.
   */
  private async posterFor(
    occurrence: Occurrence,
    itemId: string,
    destination: Destination,
    all: readonly Destination[],
    audience: Audience | null,
  ): Promise<{ readonly posterId: string | null; readonly occurrence: Occurrence }> {
    const { ownerUserId } = destination
    const kept = occurrence.posters.filter(({ committed }) => committed)
    const fits = kept.find(({ readers }) =>
      ownerUserId === undefined ? readers === null : readers?.includes(ownerUserId) === true,
    )
    if (fits !== undefined) return { posterId: fits.artifactId, occurrence }
    const readers =
      ownerUserId === undefined
        ? null
        : [
            ...new Set(
              all.flatMap(({ ownerUserId: id }) =>
                id !== undefined && audience?.seen.has(id) === true ? [id] : [],
              ),
            ),
          ]
    let current = occurrence
    try {
      // One an earlier try could not commit is freed first: it is not known to be there.
      current = await this.keepPosters(occurrence, kept)
      const before = current.posters
      const filed = await this.deps.posters.file(
        occurrence.id,
        itemId,
        readers,
        before,
        async (poster) => {
          current = { ...current, posters: [...before, poster] }
          await this.deps.occurrences.write(current)
        },
      )
      if ('id' in filed) return { posterId: filed.id, occurrence: current }
      this.goesWithout(occurrence, 'poster', filed.why, filed.detail)
    } catch (error: unknown) {
      this.goesWithout(occurrence, 'poster', 'failed', String(error))
    }
    return { posterId: null, occurrence: current }
  }

  private async owe(
    occurrence: Occurrence,
    why: readonly string[],
    retryMs: number,
    detail?: string,
  ): Promise<void> {
    const now = this.deps.now()
    const reasons = [...new Set(why)].toSorted()
    if (now - (occurrence.closedAt ?? now) >= READY_GIVE_UP_MS) {
      this.deps.logger.warn('ready notification given up: too late to send it', {
        tags: { occurrenceId: occurrence.id },
        meta: { reasons, sentTo: occurrence.settledTargetIds.length },
      })
      return this.finish(occurrence, 'given-up')
    }
    this.logOnce(
      `${occurrence.id}:owed:${reasons.join(',')}`,
      'warn',
      'ready notification not sent yet; it stays owed',
      { occurrenceId: occurrence.id, reasons, ...(detail !== undefined ? { detail } : {}) },
    )
    await this.deps.occurrences.patch(occurrence.id, { dueAt: now + retryMs })
  }

  private async finish(occurrence: Occurrence, outcome: string): Promise<void> {
    await this.deps.occurrences.close(occurrence, outcome)
    this.deps.logger.info('ready notification closed', {
      tags: { occurrenceId: occurrence.id },
      meta: {
        outcome,
        items: occurrence.items.length,
        targets: occurrence.settledTargetIds.length,
      },
    })
  }

  private async releasePosters(): Promise<void> {
    const now = this.deps.now()
    if (now < this.nextReleaseAt) return
    this.nextReleaseAt = now + HOUR_MS
    for (const old of await this.deps.occurrences.withOldPosters(now - POSTER_KEEP_MS)) {
      await this.deps.posters.release(old.id)
      await this.deps.occurrences.patch(old.id, { posters: [] })
    }
  }

  private logOnce(
    key: string,
    level: 'info' | 'warn',
    message: string,
    meta: Readonly<Record<string, unknown>>,
  ): void {
    if (this.logged.has(key)) return
    if (this.logged.size >= LOGGED_MAX) this.logged = new Set()
    this.logged.add(key)
    this.deps.logger[level](message, { meta: { ...meta } })
  }
}
