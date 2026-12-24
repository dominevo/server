/**
 * The decisions of `content/<dlv>/answers` (planning#1504), with no I/O: which steps a frozen
 * content asks, what one request of answers becomes against what the ledger already holds, and
 * how often one person may post.
 *
 * The first answer of a step STANDS. A second one (another tap, the same person's other phone,
 * a queue replayed after a restart) is answered `already` with the choice that stands, never an
 * error: the phone then shows that choice and forgets its own.
 */
import { createHash } from 'node:crypto'
import {
  type NotificationAnswer,
  type NotificationAnswerResult,
  NotificationContentSchema,
} from '@dominevo/types'

/** What the hub knows of one step of a frozen content: its choice ids, and the right one if any. */
export interface AskStepFacts {
  readonly choices: ReadonlySet<string>
  readonly correct?: string
}

export type AskSteps = ReadonlyMap<string, AskStepFacts>

/**
 * The steps a frozen content asks; `null` for a content with no answer block. Throws when the
 * bytes are not a content: they were judged before they were frozen, so that is a broken read.
 */
export function askStepsOf(bytes: Buffer): AskSteps | null {
  const raw: unknown = JSON.parse(bytes.toString('utf8'))
  const content = NotificationContentSchema.parse(raw)
  if (content.ask === undefined) return null
  return new Map(
    content.ask.steps.map((step) => [
      step.id,
      {
        choices: new Set(step.choices.map((choice) => choice.id)),
        ...(step.correct !== undefined ? { correct: step.correct } : {}),
      },
    ]),
  )
}

/** Where the hand-over of one answer to its addon stands. `pending` is the only one retried. */
export type AnswerHandover = 'pending' | 'accepted' | 'ignored' | 'dead'

/** One answered step, as the ledger keeps it. */
export interface AnswerLedgerStep {
  readonly step: string
  readonly choice: string
  /** When the person answered, clamped between the delivery and the moment it was saved. */
  readonly at: number
  /** Whether the choice was the right one; absent on a step with no right choice. */
  readonly correct?: boolean
  /** When the hub saved the answer: the hand-over's 24 h run from here, never from the tap. */
  readonly savedAt: number
  readonly handed: AnswerHandover
  /** Hand-over attempts made so far. */
  readonly attempts: number
  /** When the next attempt is due; meaningful while `handed` is `pending`. */
  readonly nextAttemptAt: number
}

/**
 * The one choice a person tapped on a raised notification that offered choices, as the ledger
 * keeps it. The first one stands: there is one per (addon, occurrence, person).
 */
export interface AnswerLedgerChoice {
  readonly choice: string
  /** When the hub took the tap and saved it: the hand-over's 24 h run from here. */
  readonly at: number
  readonly handed: AnswerHandover
  readonly attempts: number
  readonly nextAttemptAt: number
}

/** Whose row it is. */
export interface AnswerLedgerOwner {
  readonly addonId: string
  readonly occurrenceKey: string
  readonly userId: string
  /**
   * When the raise these answers belong to was queued. A key raised again once its outbox row
   * is gone ({@link ANSWERS_NEW_RAISE_AFTER_MS} later at the earliest) starts with no answers.
   */
  readonly raisedAt?: number
}

/** What a row holds: the answered steps, and the tapped choice when there is one. */
export interface AnswerLedgerHeld {
  readonly steps: readonly AnswerLedgerStep[]
  readonly choice?: AnswerLedgerChoice
}

/** Everything one person answered on one occurrence of one addon. */
export interface AnswerLedgerRow extends AnswerLedgerOwner, AnswerLedgerHeld {}

/** What a change to a whole row decided: what to keep, and what the caller wanted to know. */
export interface AnswerLedgerRowChange<T> extends AnswerLedgerHeld {
  readonly value: T
}

/**
 * What the answer id of a tapped choice is derived from, in the place of a step id. A step id
 * never holds a `#` (`NotificationAskStepIdSchema`), so the two cannot meet.
 */
export const ANSWER_CHOICE_KEY = '#choice'

const digest = (parts: readonly string[]): string =>
  createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 40)

/** The ledger row of (addon, occurrence, person). */
export function answerLedgerId(addonId: string, occurrenceKey: string, userId: string): string {
  return `ans_${digest([addonId, occurrenceKey, userId])}`
}

/**
 * The outbox keeps a raised row at least this long, and a key cannot be raised again while its
 * row is there: two raises of one key this far apart are two occurrences, nearer ones are the
 * deliveries of one.
 */
export const ANSWERS_NEW_RAISE_AFTER_MS = 7 * 24 * 3_600_000

/** Whether `owner` names a LATER raise of the key than the one the stored row belongs to. */
export function isLaterRaise(
  stored: Pick<AnswerLedgerRow, 'raisedAt'>,
  owner: Pick<AnswerLedgerRow, 'raisedAt'>,
): boolean {
  return (
    stored.raisedAt !== undefined &&
    owner.raisedAt !== undefined &&
    owner.raisedAt - stored.raisedAt >= ANSWERS_NEW_RAISE_AFTER_MS
  )
}

/**
 * The id an addon dedups one answer by: the same for every attempt of its hand-over, and a new
 * one when the key was raised again.
 */
export function answerIdOf(row: Omit<AnswerLedgerRow, 'steps'>, step: string): string {
  return digest([
    row.addonId,
    row.occurrenceKey,
    row.userId,
    step,
    ...(row.raisedAt === undefined ? [] : [String(row.raisedAt)]),
  ])
}

/** When the earliest pending hand-over of a row is due; `0` when it has none. */
export function ledgerDueAt(
  steps: readonly AnswerLedgerStep[],
  choice?: AnswerLedgerChoice,
): number {
  const due = [...steps, ...(choice === undefined ? [] : [choice])]
    .filter((held) => held.handed === 'pending')
    .map((held) => held.nextAttemptAt)
  return due.length === 0 ? 0 : Math.max(1, Math.min(...due))
}

/** What a tapped choice met in the ledger. */
export type DecidedChoice =
  | { readonly status: 'saved'; readonly choice: AnswerLedgerChoice }
  | { readonly status: 'already' }
  | { readonly status: 'taken'; readonly standing: string }

/** The first choice of a person stands: the same one again is `already`, another one is `taken`. */
export function decideChoice(
  held: AnswerLedgerChoice | undefined,
  choiceId: string,
  now: number,
): DecidedChoice {
  if (held === undefined) {
    return {
      status: 'saved',
      choice: { choice: choiceId, at: now, handed: 'pending', attempts: 0, nextAttemptAt: now },
    }
  }
  return held.choice === choiceId
    ? { status: 'already' }
    : { status: 'taken', standing: held.choice }
}

export interface DecideAnswersInput {
  /** What the ledger already holds for this person and occurrence. */
  readonly held: readonly AnswerLedgerStep[]
  readonly steps: AskSteps
  readonly answers: readonly NotificationAnswer[]
  /** When the delivery the answers came through was registered. */
  readonly registeredAt: number
  readonly now: number
}

export interface DecidedAnswers {
  readonly results: readonly NotificationAnswerResult[]
  /** The steps this request answered first, to append to the ledger. */
  readonly added: readonly AnswerLedgerStep[]
}

/** Judge each answer of one request, in order; an answer never fails the ones beside it. */
export function decideAnswers(input: DecideAnswersInput): DecidedAnswers {
  const standing = new Map(input.held.map((step) => [step.step, step.choice]))
  const added: AnswerLedgerStep[] = []
  const results: NotificationAnswerResult[] = []
  for (const answer of input.answers) {
    const facts = input.steps.get(answer.step)
    if (facts === undefined) {
      results.push({ step: answer.step, status: 'refused', reason: 'unknown-step' })
      continue
    }
    const first = standing.get(answer.step)
    if (first !== undefined) {
      results.push({ step: answer.step, status: 'already', choice: first })
      continue
    }
    if (!facts.choices.has(answer.choice)) {
      results.push({ step: answer.step, status: 'refused', reason: 'unknown-choice' })
      continue
    }
    standing.set(answer.step, answer.choice)
    added.push({
      step: answer.step,
      choice: answer.choice,
      // The phone's clock is not trusted past the two moments the hub knows.
      at: Math.min(Math.max(answer.at, input.registeredAt), input.now),
      ...(facts.correct !== undefined ? { correct: facts.correct === answer.choice } : {}),
      savedAt: input.now,
      handed: 'pending',
      attempts: 0,
      nextAttemptAt: input.now,
    })
    results.push({ step: answer.step, status: 'saved', choice: answer.choice })
  }
  return { results, added }
}

/** Requests of answers one person may post in {@link ANSWERS_RATE_WINDOW_MS}. */
export const ANSWERS_RATE_MAX = 60
/** Reads of the answers state one person may make in the same window: a budget of its own. */
export const ANSWERS_READ_RATE_MAX = 120
export const ANSWERS_RATE_WINDOW_MS = 60_000

export type AnswerRateVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly retryAfterSec: number }

/** A sliding minute per person, in memory: a restart hands everyone a fresh minute. */
export class NcAnswerRateLimiter {
  private readonly posts = new Map<string, number[]>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly max: number = ANSWERS_RATE_MAX,
  ) {}

  /** Count one request of `userId`, or refuse it with how long until the oldest one leaves. */
  take(userId: string): AnswerRateVerdict {
    const now = this.now()
    const recent = (this.posts.get(userId) ?? []).filter((at) => at > now - ANSWERS_RATE_WINDOW_MS)
    if (recent.length >= this.max) {
      this.posts.set(userId, recent)
      const freesAt = (recent[0] ?? now) + ANSWERS_RATE_WINDOW_MS
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((freesAt - now) / 1000)) }
    }
    recent.push(now)
    this.posts.set(userId, recent)
    // People who stopped posting are dropped when someone else posts.
    if (this.posts.size > 1_000) {
      for (const [id, times] of this.posts) {
        if ((times[times.length - 1] ?? 0) <= now - ANSWERS_RATE_WINDOW_MS) this.posts.delete(id)
      }
    }
    return { ok: true }
  }
}
