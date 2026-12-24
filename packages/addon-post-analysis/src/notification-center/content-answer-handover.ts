/**
 * Hands each saved answer to the addon that raised its notification (planning#1504), through
 * `notification-answers.deliver`, and does not lose one.
 *
 * The ledger is the queue: an answer is stored `pending` before the phone is told `saved`, and a
 * pass reads the rows with a hand-over due. So an answer saved a moment before a restart is
 * handed over after it. The addon answers `accepted` or `ignored`, and both are final. A call
 * that throws (the addon is restarting, has no provider yet, is being updated) is tried again
 * after 5 s, 30 s, 2 min, then every 10 min, until 24 h after the hub SAVED the answer (not
 * after the tap: a phone may post an answer a day late, and it was told `saved`); then the
 * answer is `dead`, with ONE error line that names the addon, the occurrence and the step. An
 * answer is never given up for its age before it was tried once. An addon
 * that is missing from the hub is not a special case: its answers wait out the same bound.
 *
 * Each addon has its own queue: its answers go one call at a time, a few addons at once, and a
 * call that does not come back within `ANSWER_HANDOVER_CALL_TIMEOUT_MS` is a failed attempt. So
 * one addon that hangs holds neither the others nor its own queue for long, and its rows are
 * left out of the ledger read while its queue runs, so they cannot fill it. Addons are served
 * in the order of their oldest waiting answer (by save time). A call that timed out is not
 * cancelled: the addon may still run it beside a later one, so order is not promised to it.
 *
 * The one choice a person tapped on a notification that offered choices travels the same way,
 * as `kind: 'choice'` with no step, under its own `answerId`.
 *
 * The addon dedups by `answerId`, which is the same for every attempt. No line logged here
 * carries the choice.
 */
import type {
  IScopedLogger,
  NotificationAnswerDeliverInput,
  NotificationAnswerDeliverOutput,
} from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import {
  ANSWER_CHOICE_KEY,
  type AnswerHandover,
  type AnswerLedgerChoice,
  type AnswerLedgerRow,
  type AnswerLedgerStep,
  answerIdOf,
} from './content-answers.js'
import { ANSWERS_DUE_SCAN_LIMIT, type NcContentAnswersStore } from './content-answers-store.js'

/** The waits before the second, third and fourth attempt; every later one waits the last. */
export const ANSWER_HANDOVER_BACKOFF_MS: readonly number[] = [5_000, 30_000, 120_000]
export const ANSWER_HANDOVER_STEADY_MS = 600_000
/** How long after the hub saved an answer its hand-over is still tried. */
export const ANSWER_HANDOVER_WINDOW_MS = 24 * 3_600_000
/** How many addons are handed their answers at once. */
export const ANSWER_HANDOVER_PARALLEL = 4
/** A call that has not come back by then is a failed attempt. */
export const ANSWER_HANDOVER_CALL_TIMEOUT_MS = 30_000

/** The wait after the attempt numbered `attempts` (1 = the first) failed. */
export function answerHandoverBackoffMs(attempts: number): number {
  return ANSWER_HANDOVER_BACKOFF_MS[attempts - 1] ?? ANSWER_HANDOVER_STEADY_MS
}

export interface NcAnswerHandoverDeps {
  readonly store: Pick<NcContentAnswersStore, 'due' | 'change' | 'changeRow'>
  /** `notification-answers.deliver` of one addon. Throws when the addon did not answer. */
  readonly deliver: (
    addonId: string,
    input: NotificationAnswerDeliverInput,
  ) => Promise<NotificationAnswerDeliverOutput>
  readonly logger: IScopedLogger
  readonly now?: () => number
  /** Default `ANSWER_HANDOVER_CALL_TIMEOUT_MS`. */
  readonly callTimeoutMs?: number
}

/** One answer to hand over: a step, or the tapped choice of the row. */
type Handed =
  | { readonly kind: 'step'; readonly held: AnswerLedgerStep }
  | { readonly kind: 'choice'; readonly held: AnswerLedgerChoice }

/** What one attempt decided for one answer. */
type StepOutcome =
  | { readonly handed: Exclude<AnswerHandover, 'pending'> }
  | { readonly handed: 'pending'; readonly attempts: number; readonly nextAttemptAt: number }

export class NcAnswerHandover {
  private readonly now: () => number
  private readonly callTimeoutMs: number
  private scanning: Promise<void> | null = null
  /** A pass was asked for while one read the ledger: it reads once more when that one ends. */
  private again = false
  /** The addons being handed their answers now, each with the end of its queue. */
  private readonly active = new Map<string, Promise<void>>()
  /** An addon was left out of a pass (busy, or no free slot): a pass runs when a queue ends. */
  private leftOut = false

  constructor(private readonly deps: NcAnswerHandoverDeps) {
    this.now = deps.now ?? Date.now
    this.callTimeoutMs = deps.callTimeoutMs ?? ANSWER_HANDOVER_CALL_TIMEOUT_MS
  }

  /**
   * Hand over every answer that is due, and resolve when the queues this call started or found
   * running have ended. One read of the ledger at a time: a call during one has one more read
   * run after it, so an answer saved meanwhile is not left for the next tick. An addon whose
   * queue is still running is left to it, so no answer is ever in two calls at once. Never
   * throws.
   */
  async run(): Promise<void> {
    if (this.scanning !== null) {
      this.again = true
    } else {
      const scan = this.scans().finally(() => {
        this.scanning = null
      })
      this.scanning = scan
    }
    await this.scanning
    await Promise.all(this.active.values())
  }

  private async scans(): Promise<void> {
    do {
      this.again = false
      await this.scan()
    } while (this.again)
  }

  private async scan(): Promise<void> {
    // A full read may hold nothing but the rows of a few addons: once their queues run, read
    // again without them, until a read is not full or starts nothing.
    for (;;) {
      // A queue that runs may have more due by the time it ends: one more pass then.
      if (this.active.size > 0) this.leftOut = true
      let rows: readonly AnswerLedgerRow[]
      try {
        // The addons whose queue runs are left out of the read: their rows cannot fill it.
        rows = await this.deps.store.due(this.now(), new Set(this.active.keys()))
      } catch (err) {
        this.deps.logger.warn('answers not handed over this pass: the ledger could not be read', {
          meta: { error: errMsg(err) },
        })
        return
      }
      // In the order of the read: the addon whose oldest answer was saved first goes first.
      const byAddon = new Map<string, AnswerLedgerRow[]>()
      for (const row of rows) byAddon.set(row.addonId, [...(byAddon.get(row.addonId) ?? []), row])
      let started = 0
      for (const [addonId, queue] of byAddon) {
        if (this.active.has(addonId) || this.active.size >= ANSWER_HANDOVER_PARALLEL) {
          this.leftOut = true
          continue
        }
        const task = this.drain(queue).finally(() => {
          this.active.delete(addonId)
          if (!this.leftOut) return
          this.leftOut = false
          void this.run()
        })
        this.active.set(addonId, task)
        started += 1
      }
      if (started === 0 || rows.length < ANSWERS_DUE_SCAN_LIMIT) return
    }
  }

  /** One addon's due answers, one call at a time. Never throws. */
  private async drain(rows: readonly AnswerLedgerRow[]): Promise<void> {
    for (const row of rows) {
      for (const step of row.steps) {
        const now = this.now()
        if (step.handed !== 'pending' || step.nextAttemptAt > now) continue
        const outcome = await this.attempt(row, { kind: 'step', held: step }, now)
        try {
          await this.deps.store.change(row, (held) => ({
            steps: held.map((kept) =>
              kept.step === step.step && kept.handed === 'pending' ? { ...kept, ...outcome } : kept,
            ),
            value: undefined,
          }))
        } catch (err) {
          // The outcome is not stored, so the step is tried again: the addon dedups by answerId.
          this.deps.logger.warn('the outcome of an answer hand-over could not be stored', {
            meta: { ...this.naming(row, { kind: 'step', held: step }), error: errMsg(err) },
          })
        }
      }
      await this.drainChoice(row)
    }
  }

  /** The tapped choice of a row, when its hand-over is due. Never throws. */
  private async drainChoice(row: AnswerLedgerRow): Promise<void> {
    const choice = row.choice
    const now = this.now()
    if (choice === undefined || choice.handed !== 'pending' || choice.nextAttemptAt > now) return
    const handed: Handed = { kind: 'choice', held: choice }
    const outcome = await this.attempt(row, handed, now)
    try {
      await this.deps.store.changeRow(row, (held) => ({
        steps: held.steps,
        ...(held.choice === undefined
          ? {}
          : {
              choice:
                held.choice.handed === 'pending' ? { ...held.choice, ...outcome } : held.choice,
            }),
        value: undefined,
      }))
    } catch (err) {
      // The outcome is not stored, so the choice is tried again: the addon dedups by answerId.
      this.deps.logger.warn('the outcome of an answer hand-over could not be stored', {
        meta: { ...this.naming(row, handed), error: errMsg(err) },
      })
    }
  }

  /**
   * The call, counted as a failed attempt when it does not come back in time. The call itself
   * is NOT cancelled: the addon may still be running it when the next attempt, or the next
   * answer of its queue, arrives, so the addon may see two calls at once and in any order. It
   * applies an `answerId` once, whichever call brings it.
   */
  private async deliverInTime(
    addonId: string,
    input: NotificationAnswerDeliverInput,
  ): Promise<NotificationAnswerDeliverOutput> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no answer within ${this.callTimeoutMs} ms`)),
        this.callTimeoutMs,
      )
    })
    try {
      return await Promise.race([this.deps.deliver(addonId, input), late])
    } finally {
      clearTimeout(timer)
    }
  }

  /** What a line names an answer by: its step, or that it is the choice. Never the choice itself. */
  private naming(row: AnswerLedgerRow, handed: Handed): Record<string, unknown> {
    return {
      addonId: row.addonId,
      occurrenceKey: row.occurrenceKey,
      ...(handed.kind === 'step' ? { stepId: handed.held.step } : { kind: 'choice' }),
    }
  }

  private async attempt(row: AnswerLedgerRow, handed: Handed, now: number): Promise<StepOutcome> {
    const naming = this.naming(row, handed)
    const step = handed.held
    // A choice is saved the moment the hub takes it.
    const savedAt = handed.kind === 'step' ? handed.held.savedAt : handed.held.at
    const giveUp = (reason: string): StepOutcome => {
      this.deps.logger.error('an answer was never taken by its addon: it is given up', {
        meta: { ...naming, reason, attempts: step.attempts },
      })
      return { handed: 'dead' }
    }
    // From the save, and never before one attempt: the phone was told `saved`.
    if (step.attempts > 0 && now - savedAt >= ANSWER_HANDOVER_WINDOW_MS)
      return giveUp('not-taken-in-time')
    const attempt = step.attempts + 1
    try {
      const answer = await this.deliverInTime(row.addonId, {
        occurrenceKey: row.occurrenceKey,
        userId: row.userId,
        choiceId: step.choice,
        answeredAt: step.at,
        attempt,
        ...(handed.kind === 'step'
          ? {
              answerId: answerIdOf(row, handed.held.step),
              kind: 'step',
              stepId: handed.held.step,
              ...(handed.held.correct !== undefined ? { correct: handed.held.correct } : {}),
            }
          : { answerId: answerIdOf(row, ANSWER_CHOICE_KEY), kind: 'choice' }),
      })
      this.deps.logger.info('answer handed to its addon', {
        meta: { ...naming, status: answer.status, attempt, reason: answer.reason ?? null },
      })
      return { handed: answer.status }
    } catch (err) {
      const waitMs = answerHandoverBackoffMs(attempt)
      this.deps.logger.warn('answer not taken by its addon: it is tried again', {
        meta: { ...naming, attempt, retryInMs: waitMs, error: errMsg(err) },
      })
      return { handed: 'pending', attempts: attempt, nextAttemptAt: now + waitMs }
    }
  }
}
