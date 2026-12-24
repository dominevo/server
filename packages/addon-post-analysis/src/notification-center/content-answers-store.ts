/**
 * The answers ledger (planning#1504): one durable row per (addon, occurrence, person), holding
 * every step that person answered and where its hand-over to the addon stands.
 *
 * Nothing is mirrored in memory. Every decision reads the stored row, so a hub restart, a second
 * delivery of the same occurrence and another phone of the same person all meet the same first
 * answer. A read or a write that fails THROWS: the route answers 503 and the phone keeps its
 * queue, it is never told `unknown` on a guess.
 *
 * @durable class=ledger owner=notification-center
 *   write="a person answered a step of a notification for the first time, or the hand-over of an answer to its addon moved (accepted, ignored, retried, given up)"
 *   retention="7 days after the last write of the row, swept by the records engine"
 */
import type { IScopedLogger, RecordKindHandle } from '@dominevo/types'
import { z } from 'zod'
import type { DurableLedgerBody } from '../durable/durable-record-body.js'
import { collectRecordPages } from '../durable/query-pages.js'
import type { DurableKindDeps } from '../durable/durable-wiring.js'
import {
  type AnswerLedgerRow,
  type AnswerLedgerStep,
  answerLedgerId,
  isLaterRaise,
  ledgerDueAt,
} from './content-answers.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'

const StoredStepSchema = z.object({
  step: z.string().min(1),
  choice: z.string().min(1),
  at: z.number(),
  correct: z.boolean().optional(),
  savedAt: z.number(),
  handed: z.enum(['pending', 'accepted', 'ignored', 'dead']),
  attempts: z.number().int().min(0),
  nextAttemptAt: z.number(),
})

const StoredRowSchema = z.object({
  addonId: z.string().min(1),
  occurrenceKey: z.string().min(1),
  userId: z.string().min(1),
  sourceListed: z.boolean().optional(),
  raisedAt: z.number().optional(),
  steps: z.array(StoredStepSchema),
})

/** The most rows one hand-over pass reads. */
const DUE_SCAN_LIMIT = 500

export interface NcContentAnswersStoreDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
}

/** What a change to a row decided: the steps to keep, and what the caller wanted to know. */
export interface AnswerLedgerChange<T> {
  readonly steps: readonly AnswerLedgerStep[]
  readonly value: T
}

type StoredRow = z.infer<typeof StoredRowSchema>

function rowOf(stored: StoredRow): AnswerLedgerRow {
  const { addonId, occurrenceKey, userId, sourceListed, raisedAt } = stored
  return {
    addonId,
    occurrenceKey,
    userId,
    ...(sourceListed !== undefined ? { sourceListed } : {}),
    ...(raisedAt !== undefined ? { raisedAt } : {}),
    steps: stored.steps.map(strip),
  }
}

function strip(step: AnswerLedgerStep): AnswerLedgerStep {
  return {
    step: step.step,
    choice: step.choice,
    at: step.at,
    ...(step.correct !== undefined ? { correct: step.correct } : {}),
    savedAt: step.savedAt,
    handed: step.handed,
    attempts: step.attempts,
    nextAttemptAt: step.nextAttemptAt,
  }
}

export class NcContentAnswersStore {
  private readonly rows: RecordKindHandle<DurableLedgerBody>
  private readonly logger: IScopedLogger
  /** The work running on each row: a change waits for the one before it on the same row. */
  private readonly tails = new Map<string, Promise<unknown>>()
  /** The rows already reported as not parsing. Bounded by the scan limit of a pass. */
  private readonly unparsed = new Set<string>()

  constructor(deps: NcContentAnswersStoreDeps) {
    this.rows = deps.records.kind(ncDurableRecordKinds['content-answers'])
    this.logger = deps.logger
  }

  /** The row of one person on one occurrence, or `null` when they answered nothing. Throws on a failed read. */
  async read(owner: Omit<AnswerLedgerRow, 'steps'>): Promise<AnswerLedgerRow | null> {
    const stored = await this.readById(
      answerLedgerId(owner.addonId, owner.occurrenceKey, owner.userId),
    )
    // The key was raised again: what an earlier occurrence was answered is not this one's.
    return stored === null || isLaterRaise(stored, owner) ? null : stored
  }

  private async readById(id: string): Promise<AnswerLedgerRow | null> {
    const stored = await this.rows.get(id)
    if (stored === null) return null
    const parsed = StoredRowSchema.safeParse(stored.data)
    if (!parsed.success) {
      // Never repaired and never read as "nothing answered": that would save a second answer.
      throw new Error(`the answers row ${id} does not parse`)
    }
    return rowOf(parsed.data)
  }

  /**
   * Change one row: `decide` sees what is stored now and answers the steps to keep. Changes of
   * one row run one after another, so two requests answering the same step at once meet in
   * order and the second sees the first. Nothing is written when the steps did not change.
   * Throws when the read or the write failed.
   */
  async change<T>(
    owner: Omit<AnswerLedgerRow, 'steps'>,
    decide: (held: readonly AnswerLedgerStep[]) => AnswerLedgerChange<T>,
  ): Promise<T> {
    const id = answerLedgerId(owner.addonId, owner.occurrenceKey, owner.userId)
    const earlier = this.tails.get(id) ?? Promise.resolve()
    const mine = earlier
      .catch(() => undefined)
      .then(async () => {
        const stored = await this.readById(id)
        // A later raise of the key starts empty and takes the row over.
        const kept = stored === null || isLaterRaise(stored, owner) ? null : stored
        const held = kept?.steps ?? []
        const change = decide(held)
        if (change.steps !== held) {
          const steps = change.steps.map(strip)
          // The row's facts are the first writer's: a second device of the same raise keeps them.
          const { sourceListed, raisedAt } = kept ?? owner
          await this.rows.put({
            id,
            data: {
              addonId: owner.addonId,
              occurrenceKey: owner.occurrenceKey,
              userId: owner.userId,
              ...(sourceListed !== undefined ? { sourceListed } : {}),
              ...(raisedAt !== undefined ? { raisedAt } : {}),
              steps,
              dueAt: ledgerDueAt(steps),
            },
          })
        }
        return change.value
      })
    this.tails.set(id, mine)
    try {
      return await mine
    } finally {
      if (this.tails.get(id) === mine) this.tails.delete(id)
    }
  }

  /** The rows with a hand-over due at `now`. Throws on a failed read. */
  async due(now: number): Promise<readonly AnswerLedgerRow[]> {
    const { rows, truncated } = await collectRecordPages(
      this.rows,
      { where: { dueAt: { gte: 1, lte: now } } },
      DUE_SCAN_LIMIT,
    )
    if (truncated) {
      this.logger.warn('more answers wait for their addon than one pass reads: the rest is next', {
        meta: { read: rows.length },
      })
    }
    const due: AnswerLedgerRow[] = []
    for (const row of rows) {
      const parsed = StoredRowSchema.safeParse(row.data)
      if (!parsed.success) {
        // Once per row: the pass runs on every drain tick.
        if (!this.unparsed.has(row.id)) {
          this.unparsed.add(row.id)
          this.logger.warn('an answers row does not parse: its answers are not handed over', {
            meta: { id: row.id },
          })
        }
        continue
      }
      due.push(rowOf(parsed.data))
    }
    return due
  }
}
