/**
 * The `notification-send` provider (planning#1504): the door an installed addon raises its own
 * notification through, and cancels it.
 *
 * WHO raises is the transport's `callerAddonId` stamp, read off the input and never trusted from
 * a field the caller wrote. Everything a raise needs is decided here, before a row exists: the
 * window it may leave in, its words in the hub's language, its open target, its media and its
 * recipients. A question the hub could not answer (the target catalogue, a media row, the stored
 * rows the limits are seeded from) is `failed`, which the caller raises again; it is never turned
 * into a refusal, and never into a send.
 */
import type {
  Alert,
  ClosedMoreWords,
  ArtifactRow,
  INotificationSendProvider,
  NotificationKeepContentInput,
  NotificationKeepContentOutput,
  IScopedLogger,
  JudgedNotificationContent,
  NotificationCancelInput,
  NotificationCancelOutput,
  NotificationRaiseContentRefusal,
  NotificationRaiseInput,
  NotificationRaiseOutput,
  NotificationRaiseRefusedReason,
  NotificationRaiseResult,
} from '@dominevo/types'
import { keepPushContent, type NcKeepContentPorts } from './keep-content.js'
import {
  carriedBlocks,
  decideOpenTarget,
  errMsg,
  judgeNotificationBlocks,
  judgeNotificationContent,
  moreWordsOf,
  type NotificationBlocks,
  notificationBlocksClosed,
  notificationTextClosed,
  notificationBlocksText,
  type NotificationClosedLines,
} from '@dominevo/types'
import type { NcTargetRef } from '../dispatcher.js'
import type { NcOutbox, NcOutboxPayload, NcRaiseRowResult } from '../outbox.js'
import type { NcRaiseAddonState } from './addon-state.js'
import { NcRaiseLimits, type NcRaiseLimitVerdict, RAISE_DAY_MS } from './limits.js'
import { loggedOccurrenceKey } from './logged-key.js'
import { repeatedChoiceId } from './raise-choices.js'
import {
  type NcOutboxRaise,
  RAISE_DEFAULT_LIFETIME_MS,
  raisedOpenInput,
  raiseRowInput,
  raiseRuleId,
} from './raise-row.js'
import type { RaisedFaceSubject } from './raised-face.js'
import {
  type NcRaiseCatalogue,
  raisedMediaReadableBy,
  resolveRaiseRecipient,
} from './recipients.js'

/** A raise may be held at most this long (`notBefore`): the outbox reloads only recent rows. */
export const RAISE_MAX_HOLD_MS = 24 * 3_600_000
/** The priority of a raise that names none. */
export const RAISE_DEFAULT_PRIORITY = 3
/** The alert category of an addon over its allowance. */
export const RAISE_LIMIT_ALERT_CATEGORY = 'notification-send-limit'

export type NcRaiseOutboxPort = Pick<
  NcOutbox,
  'raiseRow' | 'cancelRaised' | 'raisedSince' | 'raisedPendingCount' | 'raisedPendingContentBytes'
>

export interface NcRaiseProviderDeps {
  readonly logger: IScopedLogger
  readonly outbox: NcRaiseOutboxPort
  /** The targets as the centre reads them now, with the holders that did not answer. */
  readonly catalogue: () => Promise<NcRaiseCatalogue>
  /** The hub's language: which entry of `translations` is frozen on the row. */
  readonly language: () => string
  /** The closing line of blocks with more rows than fit, in the hub's language: `{{count}}` for the number. */
  readonly more: () => string
  /** The same, for a notification nobody opened. */
  readonly closedMore: ClosedMoreWords
  /** The row of one hub artifact, `null` for an id the store does not hold. */
  readonly describeArtifact: (artifactId: string) => Promise<ArtifactRow | null>
  readonly addonState: NcRaiseAddonState
  readonly limits?: NcRaiseLimits
  /** Tell the administrators an addon went over its allowance. Absent = the log line only. */
  readonly alert?: (alert: Alert) => Promise<void>
  readonly now?: () => number
  /** Where the content of a push made elsewhere is kept; absent = this node keeps none. */
  readonly content?: NcKeepContentPorts
  /** Told of every raise it plans, so the face of its app is known when it is sent. */
  readonly warmFace?: (raise: RaisedFaceSubject) => void
}

/** One media file of a raise, as the store described it. */
interface RaisedMedia {
  readonly artifact: NonNullable<NcOutboxPayload['artifacts']>[number]
  readonly row: ArtifactRow
}

/** A verdict that answers every recipient of the call alike. */
type RaiseWholeVerdict =
  | {
      readonly status: 'refused'
      readonly reason: NotificationRaiseRefusedReason
      readonly contentRefusal?: NotificationRaiseContentRefusal
    }
  | { readonly status: 'failed'; readonly error: string }

/** The content of a raise as the judge answered it, and what one row of it weighs. */
interface RaisedContent {
  readonly content: JudgedNotificationContent
  /** Bytes of the content as it is frozen. */
  readonly bytes: number
  /** What its blocks say in a closed notification; absent for a content the addon drew itself. */
  readonly closed?: NotificationClosedLines
  /** The blocks are drawn with something cut or left out: the text of the raise always stays. */
  readonly cut?: true
}

/** Everything of a raise that is the same for each of its recipients. */
interface RaisePlan {
  readonly raise: NcOutboxRaise
  readonly sourceName: string
  readonly priority: number
  readonly keepInFront?: NonNullable<NotificationRaiseInput['keepInFront']>
  readonly notBefore?: number
  readonly media: readonly RaisedMedia[]
  readonly content?: RaisedContent
  readonly closed?: NotificationClosedLines
  readonly catalogue: NcRaiseCatalogue
}

interface RaiseEndedWhole {
  readonly ok: false
  readonly verdict: RaiseWholeVerdict
}

type RaisePlanned = { readonly ok: true; readonly plan: RaisePlan } | RaiseEndedWhole

type RaiseMediaDescribed =
  | { readonly ok: true; readonly media: readonly RaisedMedia[] }
  | RaiseEndedWhole

/** The transport's stamp on a call, or null when the call carries none. */
function stampOf(input: object): string | null {
  const raw: unknown = Reflect.get(input, 'callerAddonId')
  return typeof raw === 'string' && raw.length > 0 ? raw : null
}

function refusedWhole(reason: NotificationRaiseRefusedReason): RaiseEndedWhole {
  return { ok: false, verdict: { status: 'refused', reason } }
}

function failedWhole(error: string): RaiseEndedWhole {
  return { ok: false, verdict: { status: 'failed', error } }
}

type RaiseContentJudged =
  | {
      readonly ok: true
      readonly content?: RaisedContent
      /** The blocks as text: the body of a raise that wrote none. */
      readonly said?: string
      /** The blocks as they were sent. */
      readonly blocks?: NotificationBlocks
    }
  | RaiseEndedWhole

type RaisedEntry = NonNullable<NotificationRaiseInput['translations']>[string]

/** The entry of `translations` for the hub's language: the locale itself, else its language. */
function entryFor(
  input: Pick<NotificationRaiseInput, 'translations'>,
  language: string,
): RaisedEntry | undefined {
  const wanted = language.toLowerCase()
  const entries = Object.entries(input.translations ?? {})
  const match =
    entries.find(([locale]) => locale.toLowerCase() === wanted) ??
    entries.find(([locale]) => locale.toLowerCase().split(/[-_]/)[0] === wanted)
  return match?.[1]
}

/** What the raise draws, from its content draft or from its blocks; at most one of them. */
function judgeRaisedContent(
  input: Pick<NotificationRaiseInput, 'content' | 'blocks' | 'translations'>,
  language: string,
  more: string,
  closedMore: ClosedMoreWords,
): RaiseContentJudged {
  const given = entryFor(input, language)?.blocks ?? input.blocks
  if (input.content === undefined && given === undefined) return { ok: true }
  const translated = Object.values(input.translations ?? {}).some((t) => t.blocks !== undefined)
  // Whatever the hub speaks: a producer's mistake is the same on every hub.
  if (input.content !== undefined && (given !== undefined || translated)) {
    return refusedWhole('content-and-blocks')
  }
  const blocks = given === undefined ? undefined : judgeNotificationBlocks(given, moreWordsOf(more))
  const judged = blocks ?? judgeNotificationContent(input.content)
  if (!judged.ok) {
    return {
      ok: false,
      verdict: {
        status: 'refused',
        reason: 'content-refused',
        contentRefusal: {
          reason: judged.reason,
          ...(judged.detail !== undefined ? { detail: judged.detail } : {}),
        },
      },
    }
  }
  return {
    ok: true,
    content: {
      content: judged.content,
      bytes: Buffer.byteLength(judged.json, 'utf8'),
      ...(blocks?.ok !== true
        ? {}
        : blocks.whole
          ? { closed: notificationBlocksClosed(blocks.blocks, closedMore) }
          : { cut: true }),
    },
    ...(blocks?.ok === true
      ? { said: notificationBlocksText(blocks.blocks, undefined, more), blocks: blocks.blocks }
      : {}),
  }
}

/**
 * The title and body in the hub's language when the addon gave them, else its own. `said` stands
 * for a body that is empty.
 */
export function raisedWords(
  input: Pick<NotificationRaiseInput, 'title' | 'body' | 'translations'>,
  language: string,
  said = '',
): Pick<NcOutboxRaise, 'title' | 'body'> {
  const { title, body } = entryFor(input, language) ?? input
  return { title, body: body.trim() === '' ? said || body : body }
}

function mediaName(mediaType: string, index: number, mime: string): string {
  const extension = mime.split('/')[1]?.split(/[+;]/)[0] ?? 'bin'
  return `${mediaType}-${index + 1}.${extension}`
}

export class NcRaiseProvider {
  private readonly now: () => number
  private readonly limits: NcRaiseLimits
  /** The seed of an addon's counters while it is being read: one per addon, shared. */
  private readonly seeding = new Map<string, Promise<void>>()
  /** The end of the last raise or cancel on each key that still has one running. */
  private readonly keyTails = new Map<string, Promise<void>>()

  constructor(private readonly deps: NcRaiseProviderDeps) {
    this.now = deps.now ?? Date.now
    this.limits = deps.limits ?? new NcRaiseLimits()
  }

  provider(): INotificationSendProvider {
    return {
      raise: (input) => this.raise(input),
      cancel: (input) => this.cancel(input),
      keepContent: (input) => this.keepContent(input),
      getSupport: async () => ({ subject: true, blocks: true }),
    }
  }

  async raise(input: NotificationRaiseInput): Promise<NotificationRaiseOutput> {
    const caller = stampOf(input)
    if (caller === null) {
      this.deps.logger.warn('raise refused: the call carries no addon stamp', {
        meta: {
          occurrenceKey: loggedOccurrenceKey(input.occurrenceKey, input.subject !== undefined),
          recipients: input.recipients.length,
        },
      })
      return this.answerAll(input, { status: 'refused', reason: 'caller-required' })
    }
    // The key is taken before anything is read: a cancel that arrives while this raise is still
    // planning waits for its rows, and a raise that waited is planned as of its own turn.
    return this.withKey(caller, input.occurrenceKey, async () => {
      const planned = await this.plan(caller, input)
      if (!planned.ok) {
        this.deps.logger.warn('raise not queued', {
          meta: {
            addonId: caller,
            occurrenceKey: loggedOccurrenceKey(input.occurrenceKey, input.subject !== undefined),
            ...planned.verdict,
          },
        })
        return this.answerAll(input, planned.verdict)
      }
      return this.raisePlanned(caller, input, planned.plan)
    })
  }

  /** Write the rows of a planned raise, one per target, under the lock of its key. */
  private async raisePlanned(
    caller: string,
    input: NotificationRaiseInput,
    plan: RaisePlan,
  ): Promise<NotificationRaiseOutput> {
    const results: NotificationRaiseResult[] = []
    for (const [recipient, named] of input.recipients.entries()) {
      const resolved = resolveRaiseRecipient(named, plan.catalogue)
      if (resolved.kind !== 'targets') {
        const targetId = resolved.targetId === undefined ? {} : { targetId: resolved.targetId }
        results.push(
          resolved.kind === 'refused'
            ? { recipient, ...targetId, status: 'refused', reason: resolved.reason }
            : { recipient, ...targetId, status: 'failed', error: resolved.error },
        )
        this.deps.logger.warn('raise not queued for a recipient', {
          meta: {
            addonId: caller,
            occurrenceKey: loggedOccurrenceKey(input.occurrenceKey, input.subject !== undefined),
            recipient,
            ...resolved,
          },
        })
        continue
      }
      for (const target of resolved.targets) {
        results.push(await this.raiseFor(plan, recipient, target))
      }
      if (resolved.partial !== undefined) {
        // The known targets are queued; a holder that did not answer may own more of them.
        results.push({ recipient, status: 'failed', error: resolved.partial })
        this.deps.logger.warn('raise queued for the targets that were read only', {
          meta: {
            addonId: caller,
            occurrenceKey: loggedOccurrenceKey(input.occurrenceKey, input.subject !== undefined),
            recipient,
            queuedFor: resolved.targets.map((target) => target.id),
            unreadable: plan.catalogue.unreadable.map((holder) => holder.addonId),
          },
        })
      }
    }
    return { results }
  }

  keepContent(input: NotificationKeepContentInput): Promise<NotificationKeepContentOutput> {
    return keepPushContent(
      {
        logger: this.deps.logger,
        now: this.now,
        more: moreWordsOf(this.deps.more()),
        ...(this.deps.content !== undefined ? { ports: this.deps.content } : {}),
      },
      stampOf(input),
      input,
    )
  }

  async cancel(input: NotificationCancelInput): Promise<NotificationCancelOutput> {
    const caller = stampOf(input)
    if (caller === null) {
      // An unstamped caller owns no key, so each of them is one it does not have.
      this.deps.logger.warn('cancel answered not-found: the call carries no addon stamp', {
        meta: { keys: input.occurrenceKeys.length },
      })
      return {
        results: input.occurrenceKeys.map((occurrenceKey) => ({
          occurrenceKey,
          status: 'not-found' as const,
          rows: 0,
        })),
      }
    }
    const ruleId = raiseRuleId(caller)
    const results: NotificationCancelOutput['results'] = []
    for (const occurrenceKey of input.occurrenceKeys) {
      const answer = await this.withKey(caller, occurrenceKey, () =>
        this.deps.outbox.cancelRaised(ruleId, occurrenceKey),
      )
      results.push({ occurrenceKey, status: answer.status, rows: answer.rows })
    }
    this.deps.logger.info('raised notifications cancelled by their addon', {
      meta: { addonId: caller, results },
    })
    return { results }
  }

  private answerAll(
    input: NotificationRaiseInput,
    verdict: RaiseWholeVerdict,
  ): NotificationRaiseOutput {
    return { results: input.recipients.map((_, recipient) => ({ recipient, ...verdict })) }
  }

  /** Decide what is common to every recipient, or the one answer they all get. */
  private async plan(caller: string, input: NotificationRaiseInput): Promise<RaisePlanned> {
    const now = this.now()
    const due = input.notBefore !== undefined && input.notBefore > now ? input.notBefore : now
    if (due - now > RAISE_MAX_HOLD_MS) return refusedWhole('too-early')
    const notAfter = input.notAfter ?? due + RAISE_DEFAULT_LIFETIME_MS
    if (notAfter <= now || notAfter < due) return refusedWhole('too-late')
    if (input.open !== undefined && decideOpenTarget(raisedOpenInput(input.open)) === undefined) {
      return refusedWhole('bad-open')
    }
    // Before anything is read or written, like the content: a tap names a choice by its id.
    if (input.choices !== undefined && repeatedChoiceId(input.choices) !== undefined) {
      return refusedWhole('bad-choices')
    }
    // Judged once, before anything is read or written: every row of the raise then holds the
    // same judged value, and a draft the judge refuses queues nothing.
    const judged = judgeRaisedContent(
      input,
      this.deps.language(),
      this.deps.more(),
      this.deps.closedMore,
    )
    if (!judged.ok) return judged
    const { blocks } = judged
    const described = await this.describeMedia(caller, input)
    if (!described.ok) return described
    const { media } = described
    let catalogue: NcRaiseCatalogue
    try {
      catalogue = await this.deps.catalogue()
      await this.seedLimits(caller, now)
    } catch (err) {
      return failedWhole(errMsg(err))
    }
    const ownBody = (entryFor(input, this.deps.language()) ?? input).body.trim()
    const carried =
      blocks === undefined
        ? undefined
        : carriedBlocks(blocks, {
            more: this.deps.more(),
            body: ownBody === '' ? 'said' : 'own',
          })
    // The blocks are kept on every row beside the drawing, and count with it.
    const content =
      judged.content === undefined || carried === undefined
        ? judged.content
        : {
            ...judged.content,
            bytes: judged.content.bytes + Buffer.byteLength(JSON.stringify(carried), 'utf8'),
          }
    const repeats = ownBody === '' || input.bodyRepeatsContent === true
    // A drawing of the addon's own has no rows to close: the first lines of its body are said.
    const closed =
      content === undefined || content.cut === true || !repeats
        ? undefined
        : (content.closed ??
          (ownBody === '' ? undefined : notificationTextClosed(ownBody, this.deps.closedMore)))
    const source = await this.deps.addonState.describe(caller)
    const raise: NcOutboxRaise = {
      addonId: caller,
      occurrenceKey: input.occurrenceKey,
      ...raisedWords(input, this.deps.language(), judged.said),
      ...(carried !== undefined ? { blocks: carried } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.open !== undefined ? { open: input.open } : {}),
      notAfter,
      ...(due > now ? { notBefore: due } : {}),
      ...(source.listed !== null ? { sourceListed: source.listed } : {}),
      ...(input.choices !== undefined ? { choices: input.choices } : {}),
      ...(input.subject !== undefined
        ? { subjectIds: input.subject.ids }
        : source.asksAudience === true
          ? { subjectIds: [] }
          : {}),
    }
    this.deps.warmFace?.(raise)
    return {
      ok: true,
      plan: {
        raise,
        sourceName: source.name,
        priority: input.priority ?? RAISE_DEFAULT_PRIORITY,
        ...(input.keepInFront !== undefined ? { keepInFront: input.keepInFront } : {}),
        ...(due > now ? { notBefore: due } : {}),
        media,
        ...(content !== undefined ? { content } : {}),
        // A body the addon wrote is shown as it is, unless it says it is the drawing again.
        ...(closed !== undefined ? { closed } : {}),
        catalogue,
      },
    }
  }

  /** The media rows of a raise, or the answer that ends it: a file must be stored and the caller's own. */
  private async describeMedia(
    caller: string,
    input: NotificationRaiseInput,
  ): Promise<RaiseMediaDescribed> {
    const media: RaisedMedia[] = []
    for (const [index, named] of (input.media ?? []).entries()) {
      let row: ArtifactRow | null
      try {
        row = await this.deps.describeArtifact(named.artifactId)
      } catch (err) {
        return failedWhole(`media could not be read: ${errMsg(err)}`)
      }
      if (row === null || row.state !== 'committed') {
        return refusedWhole('media-unavailable')
      }
      if (row.owner.addonId !== caller) return refusedWhole('media-not-yours')
      media.push({
        row,
        artifact: {
          mediaType: named.mediaType,
          artifactId: named.artifactId,
          mime: row.mime,
          name: mediaName(named.mediaType, index, row.mime),
        },
      })
    }
    return { ok: true, media }
  }

  /** Seed the counters of an addon from its stored rows, once. A failed read throws: no guess. */
  private async seedLimits(caller: string, now: number): Promise<void> {
    if (this.limits.isSeeded(caller)) return
    const running = this.seeding.get(caller)
    if (running !== undefined) return running
    const seed = this.seedOnce(caller, now).finally(() => {
      this.seeding.delete(caller)
    })
    this.seeding.set(caller, seed)
    return seed
  }

  private async seedOnce(caller: string, now: number): Promise<void> {
    // A row due within the last day was queued at most one hold before that.
    const since = now - RAISE_DAY_MS - RAISE_MAX_HOLD_MS
    const rows = await this.deps.outbox.raisedSince(raiseRuleId(caller), since)
    this.limits.seed(
      caller,
      rows.map((row) => {
        const notBefore = row.payload.raise?.notBefore
        return {
          targetId: row.targetId,
          at: row.createdAt,
          ...(notBefore !== undefined ? { notBefore } : {}),
        }
      }),
      now,
    )
  }

  /**
   * Run one piece of work on a key of an addon after every earlier one on it has ended. A raise
   * plans, then writes one row per target, one after another, and a cancel of its key must find
   * all of them or none: neither runs inside the other. Work on a key waits only for work that began before
   * it, so nothing waits in a circle, and work that throws frees the key like any other.
   */
  private async withKey<T>(
    addonId: string,
    occurrenceKey: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const key = `${addonId}\u0000${occurrenceKey}`
    const earlier = this.keyTails.get(key) ?? Promise.resolve()
    let release: () => void = () => undefined
    const mine = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = earlier.then(() => mine)
    this.keyTails.set(key, tail)
    await earlier
    try {
      return await work()
    } finally {
      release()
      if (this.keyTails.get(key) === tail) this.keyTails.delete(key)
    }
  }

  private async raiseFor(
    plan: RaisePlan,
    recipient: number,
    target: NcTargetRef,
  ): Promise<NotificationRaiseResult> {
    const { raise } = plan
    const base = { recipient, targetId: target.id }
    const meta = {
      addonId: raise.addonId,
      occurrenceKey: loggedOccurrenceKey(raise.occurrenceKey, raise.subjectIds !== undefined),
      targetId: target.id,
    }
    if (plan.media.some((media) => !raisedMediaReadableBy(media.row.read, target))) {
      this.deps.logger.warn('raise not queued: the recipient may not read its media', { meta })
      return { ...base, status: 'refused', reason: 'media-not-readable' }
    }
    const now = this.now()
    const ruleId = raiseRuleId(raise.addonId)
    // Held for later: outside the two ten-minute windows, inside the day it is due in and the
    // waiting cap.
    const { notBefore } = plan
    const verdict = this.limits.check(
      raise.addonId,
      target.id,
      now,
      this.deps.outbox.raisedPendingCount(ruleId),
      notBefore,
      plan.content === undefined
        ? undefined
        : {
            pendingBytes: this.deps.outbox.raisedPendingContentBytes(ruleId),
            bytes: plan.content.bytes,
          },
    )
    if (!verdict.ok) {
      await this.reportOverLimit(plan, target, verdict, now)
      return {
        ...base,
        status: 'refused',
        reason: 'rate-limited',
        retryAfterMs: verdict.retryAfterMs,
      }
    }
    // The place is taken before the write is awaited, so a raise running beside this one sees
    // it; it is given back below unless the row is new.
    const contentBytes = plan.content?.bytes ?? 0
    this.limits.count(raise.addonId, target.id, now, notBefore, contentBytes)
    let queued = false
    let answer: NcRaiseRowResult
    try {
      answer = await this.deps.outbox.raiseRow(
        raiseRowInput({
          raise,
          targetId: target.id,
          sourceName: plan.sourceName,
          priority: plan.priority,
          ...(plan.keepInFront !== undefined ? { keepInFront: plan.keepInFront } : {}),
          now,
          ...(notBefore !== undefined ? { notBefore } : {}),
          artifacts: plan.media.map((media) => media.artifact),
          ...(plan.content !== undefined ? { content: plan.content.content } : {}),
          ...(plan.closed !== undefined ? { closed: plan.closed } : {}),
        }),
      )
      queued = answer.status === 'queued'
    } finally {
      // Only a row that is new costs allowance: raising a key again is free, and so is a row
      // that was not stored, whether the write answered so or threw.
      this.limits.settle(raise.addonId, target.id, notBefore ?? now, queued, contentBytes)
    }
    if (answer.status === 'failed') {
      this.deps.logger.warn('raise not stored', { meta: { ...meta, error: answer.error } })
      return { ...base, status: 'failed', error: answer.error }
    }
    return { ...base, status: answer.status, deliveryId: answer.id }
  }

  /** One warning and one administrator alert per window; every refusal still answers the caller. */
  private async reportOverLimit(
    plan: RaisePlan,
    target: NcTargetRef,
    verdict: Exclude<NcRaiseLimitVerdict, { ok: true }>,
    now: number,
  ): Promise<void> {
    const { addonId } = plan.raise
    if (!this.limits.shouldReport(addonId, now)) return
    this.deps.logger.warn('an addon is over its notification allowance: its raises are refused', {
      meta: {
        addonId,
        targetId: target.id,
        limit: verdict.limit,
        count: verdict.count,
        retryAfterMs: verdict.retryAfterMs,
      },
    })
    if (this.deps.alert === undefined) return
    try {
      await this.deps.alert({
        id: `${RAISE_LIMIT_ALERT_CATEGORY}:${addonId}`,
        category: RAISE_LIMIT_ALERT_CATEGORY,
        severity: 'warning',
        title: `${plan.sourceName} is sending too many notifications`,
        message: `${plan.sourceName} went over its notification allowance (${verdict.limit}, ${verdict.count} queued). Further notifications from it are refused until the window frees.`,
        status: 'active',
        read: false,
        createdAt: now,
        updatedAt: now,
        source: { type: 'addon', id: addonId },
        metadata: { addonId, limit: verdict.limit, count: verdict.count },
      })
    } catch (err) {
      this.deps.logger.warn('the over-allowance alert could not be raised', {
        meta: { addonId, error: errMsg(err) },
      })
    }
  }
}
