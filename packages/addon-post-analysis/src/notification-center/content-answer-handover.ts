/**
 * Hands each saved answer to the addon that raised its notification (planning#1504), through
 * `notification-answers.deliver`, and does not lose one.
 *
 * The ledger is the queue: an answer is stored `pending` before the phone is told `saved`, and a
 * pass reads the rows with a hand-over due. So an answer saved a moment before a restart is
 * handed over after it. The addon answers `accepted` or `ignored`, and both are final. A call
 * that throws (the addon is restarting, has no provider yet, is being updated) is tried again
 * after 5 s, 30 s, 2 min, then every 10 min, until 24 h after the answer; then the answer is
 * `dead`, with ONE error line that names the addon, the occurrence and the step. An addon that
 * was removed ends its answers the same way at once.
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
  type AnswerHandover,
  type AnswerLedgerRow,
  type AnswerLedgerStep,
  answerIdOf,
} from './content-answers.js'
import type { NcContentAnswersStore } from './content-answers-store.js'

/** The waits before the second, third and fourth attempt; every later one waits the last. */
export const ANSWER_HANDOVER_BACKOFF_MS: readonly number[] = [5_000, 30_000, 120_000]
export const ANSWER_HANDOVER_STEADY_MS = 600_000
/** How long after an answer its hand-over is still tried. */
export const ANSWER_HANDOVER_WINDOW_MS = 24 * 3_600_000

/** The wait after the attempt numbered `attempts` (1 = the first) failed. */
export function answerHandoverBackoffMs(attempts: number): number {
  return ANSWER_HANDOVER_BACKOFF_MS[attempts - 1] ?? ANSWER_HANDOVER_STEADY_MS
}

export interface NcAnswerHandoverDeps {
  readonly store: Pick<NcContentAnswersStore, 'due' | 'change'>
  /** `notification-answers.deliver` of one addon. Throws when the addon did not answer. */
  readonly deliver: (
    addonId: string,
    input: NotificationAnswerDeliverInput,
  ) => Promise<NotificationAnswerDeliverOutput>
  /**
   * Whether the addon was removed from the hub (confirmed, never a guess). `wasListed` is what
   * the roster said when it raised: an addon the roster never listed cannot be told removed.
   * Never throws.
   */
  readonly sourceGone: (addonId: string, wasListed: boolean | undefined) => Promise<boolean>
  readonly logger: IScopedLogger
  readonly now?: () => number
}

/** What one attempt decided for one step. */
type StepOutcome =
  | { readonly handed: Exclude<AnswerHandover, 'pending'> }
  | { readonly handed: 'pending'; readonly attempts: number; readonly nextAttemptAt: number }

export class NcAnswerHandover {
  private readonly now: () => number
  private running: Promise<void> | null = null
  /** A pass was asked for while one ran: it runs once more when that one ends. */
  private again = false

  constructor(private readonly deps: NcAnswerHandoverDeps) {
    this.now = deps.now ?? Date.now
  }

  /**
   * Hand over every answer that is due. One pass at a time: a call during a pass joins it and
   * has one more pass run after it, so an answer saved meanwhile is not left for the next tick
   * and no answer is ever in two calls at once. Never throws.
   */
  run(): Promise<void> {
    if (this.running !== null) {
      this.again = true
      return this.running
    }
    const pass = this.passes().finally(() => {
      this.running = null
    })
    this.running = pass
    return pass
  }

  private async passes(): Promise<void> {
    do {
      this.again = false
      await this.pass()
    } while (this.again)
  }

  private async pass(): Promise<void> {
    const now = this.now()
    let rows: readonly AnswerLedgerRow[]
    try {
      rows = await this.deps.store.due(now)
    } catch (err) {
      this.deps.logger.warn('answers not handed over this pass: the ledger could not be read', {
        meta: { error: errMsg(err) },
      })
      return
    }
    for (const row of rows) {
      for (const step of row.steps) {
        if (step.handed !== 'pending' || step.nextAttemptAt > now) continue
        const outcome = await this.attempt(row, step, now)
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
            meta: { ...this.naming(row, step), error: errMsg(err) },
          })
        }
      }
    }
  }

  private naming(row: AnswerLedgerRow, step: AnswerLedgerStep): Record<string, unknown> {
    return { addonId: row.addonId, occurrenceKey: row.occurrenceKey, stepId: step.step }
  }

  private async attempt(
    row: AnswerLedgerRow,
    step: AnswerLedgerStep,
    now: number,
  ): Promise<StepOutcome> {
    const naming = this.naming(row, step)
    const giveUp = (reason: string): StepOutcome => {
      this.deps.logger.error('an answer was never taken by its addon: it is given up', {
        meta: { ...naming, reason, attempts: step.attempts },
      })
      return { handed: 'dead' }
    }
    if (await this.deps.sourceGone(row.addonId, row.sourceListed))
      return giveUp('source-unavailable')
    if (now - step.at >= ANSWER_HANDOVER_WINDOW_MS) return giveUp('not-taken-in-time')
    const attempt = step.attempts + 1
    try {
      const answer = await this.deps.deliver(row.addonId, {
        answerId: answerIdOf(row, step.step),
        kind: 'step',
        occurrenceKey: row.occurrenceKey,
        userId: row.userId,
        stepId: step.step,
        choiceId: step.choice,
        ...(step.correct !== undefined ? { correct: step.correct } : {}),
        answeredAt: step.at,
        attempt,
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
