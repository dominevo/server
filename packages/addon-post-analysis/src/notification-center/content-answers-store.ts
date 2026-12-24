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
import {
  type IScopedLogger,
  RECORD_QUERY_MAX,
  type RecordKindHandle,
  type RecordRow,
} from '@dominevo/types'
import { z } from 'zod'
import type { DurableLedgerBody } from '../durable/durable-record-body.js'
import type { DurableKindDeps } from '../durable/durable-wiring.js'
import {
  type AnswerLedgerChoice,
  type AnswerLedgerHeld,
  type AnswerLedgerOwner,
  type AnswerLedgerRow,
  type AnswerLedgerRowChange,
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

const StoredChoiceSchema = z.object({
  choice: z.string().min(1),
  at: z.number(),
  handed: z.enum(['pending', 'accepted', 'ignored', 'dead']),
  attempts: z.number().int().min(0),
  nextAttemptAt: z.number(),
})

const StoredRowSchema = z.object({
  addonId: z.string().min(1),
  occurrenceKey: z.string().min(1),
  userId: z.string().min(1),
  raisedAt: z.number().optional(),
  steps: z.array(StoredStepSchema),
  choice: StoredChoiceSchema.optional(),
})

/** The most rows one hand-over pass reads. */
export const ANSWERS_DUE_SCAN_LIMIT = 500
/** How many due rows one read walks at most, the rows of busy addons included. */
const DUE_WALK_LIMIT = 10 * ANSWERS_DUE_SCAN_LIMIT

/** When the oldest item of a row that still waits for its addon, a step or the choice, was saved. */
function oldestWaiting(row: AnswerLedgerRow): number {
  return Math.min(
    ...row.steps.filter((step) => step.handed === 'pending').map((step) => step.savedAt),
    row.choice?.handed === 'pending' ? row.choice.at : Number.MAX_SAFE_INTEGER,
  )
}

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
  const { addonId, occurrenceKey, userId, raisedAt } = stored
  return {
    addonId,
    occurrenceKey,
    userId,
    ...(raisedAt !== undefined ? { raisedAt } : {}),
    steps: stored.steps.map(strip),
    ...(stored.choice !== undefined ? { choice: stored.choice } : {}),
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

function stripChoice(choice: AnswerLedgerChoice): AnswerLedgerChoice {
  return {
    choice: choice.choice,
    at: choice.at,
    handed: choice.handed,
    attempts: choice.attempts,
    nextAttemptAt: choice.nextAttemptAt,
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
  async read(owner: AnswerLedgerOwner): Promise<AnswerLedgerRow | null> {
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
   * Change the steps of one row: `decide` sees the steps stored now and answers the ones to
   * keep. The tapped choice of the row is kept as it is. See `changeRow`.
   */
  async change<T>(
    owner: AnswerLedgerOwner,
    decide: (held: readonly AnswerLedgerStep[]) => AnswerLedgerChange<T>,
  ): Promise<T> {
    return this.changeRow(owner, (held) => {
      const change = decide(held.steps)
      return {
        steps: change.steps,
        ...(held.choice !== undefined ? { choice: held.choice } : {}),
        value: change.value,
      }
    })
  }

  /**
   * Change one row: `decide` sees what is stored now and answers what to keep. Changes of one
   * row run one after another, so two requests answering the same step, or tapping two choices,
   * at once meet in order and the second sees the first. Nothing is written when neither the
   * steps nor the choice changed. Throws when the read or the write failed.
   */
  async changeRow<T>(
    owner: AnswerLedgerOwner,
    decide: (held: AnswerLedgerHeld) => AnswerLedgerRowChange<T>,
  ): Promise<T> {
    const id = answerLedgerId(owner.addonId, owner.occurrenceKey, owner.userId)
    const earlier = this.tails.get(id) ?? Promise.resolve()
    const mine = earlier
      .catch(() => undefined)
      .then(async () => {
        const stored = await this.readById(id)
        // An outcome of an EARLIER raise of the key must not land on the answers of this one.
        if (stored !== null && isLaterRaise(owner, stored)) {
          throw new Error('the key was raised again: this change belongs to its earlier raise')
        }
        // A later raise of the key starts empty and takes the row over.
        const kept = stored === null || isLaterRaise(stored, owner) ? null : stored
        const held: AnswerLedgerHeld = {
          steps: kept?.steps ?? [],
          ...(kept?.choice !== undefined ? { choice: kept.choice } : {}),
        }
        const change = decide(held)
        if (change.steps !== held.steps || change.choice !== held.choice) {
          const steps = change.steps.map(strip)
          const choice = change.choice === undefined ? undefined : stripChoice(change.choice)
          // The row's facts are the first writer's: a second device of the same raise keeps them.
          const { raisedAt } = kept ?? owner
          await this.rows.put({
            id,
            data: {
              addonId: owner.addonId,
              occurrenceKey: owner.occurrenceKey,
              userId: owner.userId,
              ...(raisedAt !== undefined ? { raisedAt } : {}),
              steps,
              ...(choice !== undefined ? { choice } : {}),
              dueAt: ledgerDueAt(steps, choice),
            },
          })
          // Only now are they gone: a write that failed, or none, leaves the earlier raise's row.
          if (stored !== null && kept === null) this.sayDropped(stored)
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

  /** A later raise took the row over: say what the earlier one was answered, when it was. */
  private sayDropped(earlier: AnswerLedgerRow): void {
    if (earlier.steps.length === 0 && earlier.choice === undefined) return
    const waiting = earlier.steps.filter((step) => step.handed === 'pending')
    this.logger.warn('a key was raised again: the answers of its earlier raise are dropped', {
      meta: {
        addonId: earlier.addonId,
        occurrenceKey: earlier.occurrenceKey,
        steps: earlier.steps.length,
        neverHandedOver: waiting.map((step) => step.step),
        choiceNeverHandedOver: earlier.choice?.handed === 'pending',
      },
    })
  }

  /**
   * The rows with a hand-over due at `now`, at most `ANSWERS_DUE_SCAN_LIMIT`, the one whose
   * oldest waiting item (an answered step or a tapped choice) was saved first at the head. The
   * rows of the addons in `busy` are
   * walked past and do not count, so an addon with many rows waiting cannot fill the read and
   * keep the others out. Throws on a failed read.
   */
  async due(
    now: number,
    busy: ReadonlySet<string> = new Set(),
  ): Promise<readonly AnswerLedgerRow[]> {
    const rows: RecordRow<DurableLedgerBody>[] = []
    let cursor: string | undefined
    let truncated = false
    for (let walked = 0; ; ) {
      const page = await this.rows.query({
        where: { dueAt: { gte: 1, lte: now } },
        limit: RECORD_QUERY_MAX,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      walked += page.records.length
      rows.push(...page.records.filter((row) => !busy.has(String(row.data['addonId']))))
      truncated = rows.length >= ANSWERS_DUE_SCAN_LIMIT || walked >= DUE_WALK_LIMIT
      if (truncated || page.nextCursor === null) break
      cursor = page.nextCursor
    }
    if (truncated) {
      this.logger.warn('more answers wait for their addon than one pass reads: the rest is next', {
        meta: { read: rows.length },
      })
    }
    const due: AnswerLedgerRow[] = []
    for (const row of rows.slice(0, ANSWERS_DUE_SCAN_LIMIT)) {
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
    return due.sort((a, b) => oldestWaiting(a) - oldestWaiting(b))
  }
}
