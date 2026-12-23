import type { IScopedLogger } from '@dominevo/types'
import { type NcEnqueueResult, failedRows } from './enqueue-result.js'
import type { NcOutboxEnqueueInput } from './outbox.js'

/**
 * The gaps between the tries of a row the outbox refused (planning#1505): about a minute in all,
 * so a hub busy for a few seconds does not lose a notification. After the last try the row is
 * given up with an error naming the device and the target. The bound IS the row's useful life:
 * a notification a minute late is still news, one an hour late is not.
 */
export const REFUSED_ROW_GAPS_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 20_000, 20_000]

/** Rows held at once; past it the OLDEST is given up with an error. */
export const REFUSED_ROW_QUEUE_CAP = 200

/** What the owner of a refused row says about it. */
export interface RefusedRowContext {
  /** The line's subject, e.g. `notification row`. */
  readonly what: string
  readonly meta?: Record<string, unknown>
  /** Called once per row a later try stored (not for the caller's own first attempt). */
  readonly onLanded?: (input: NcOutboxEnqueueInput) => void
}

interface HeldRow {
  readonly id: string
  readonly input: NcOutboxEnqueueInput
  readonly context: RefusedRowContext
  /** Index of the next gap to wait; one past the last gap means the row is given up. */
  attempt: number
  dueAt: number
}

export interface NcRefusedRowQueueDeps {
  readonly enqueue: (inputs: readonly NcOutboxEnqueueInput[]) => Promise<NcEnqueueResult>
  /** False when the row's rule is gone: its row is dropped, not enqueued. */
  readonly wanted: (input: NcOutboxEnqueueInput) => Promise<boolean>
  /** A row left the queue without being stored: the outbox forgets its failed id. */
  readonly forget: (ids: readonly string[]) => void
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly gapsMs?: readonly number[]
  readonly cap?: number
}

/**
 * ONE queue and ONE timer for every row the outbox refused and whose owner has no tick to come
 * back on (an instant rule, an alarm or export push, a grouped close). The first attempt is the
 * owner's own; this takes over from there, off the serialized evaluation chain. A row is offered
 * again under the SAME id, so a try that lands after a slow first one is a dedup hit, never a
 * second row.
 */
export class NcRefusedRowQueue {
  private readonly held = new Map<string, HeldRow>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private stopped = false
  private readonly gaps: readonly number[]
  private readonly cap: number
  private readonly now: () => number

  constructor(private readonly deps: NcRefusedRowQueueDeps) {
    this.gaps = deps.gapsMs ?? REFUSED_ROW_GAPS_MS
    this.cap = deps.cap ?? REFUSED_ROW_QUEUE_CAP
    this.now = deps.now ?? ((): number => Date.now())
  }

  get size(): number {
    return this.held.size
  }

  /** Take over the rows `first` says were refused. Says so on the record; never throws. */
  offer(
    inputs: readonly NcOutboxEnqueueInput[],
    first: NcEnqueueResult,
    context: RefusedRowContext,
  ): void {
    const refused = failedRows(first)
    if (refused.length === 0) return
    for (const [index, row] of first.rows.entries()) {
      const input = inputs[index]
      if (row.status !== 'failed' || input === undefined) continue
      this.hold({ id: row.id, input, context, attempt: 0, dueAt: this.now() + this.delayOf(0) })
    }
    const sample = refused[0]
    const device = inputs[first.rows.findIndex((row) => row.status === 'failed')]?.deviceId
    this.deps.logger.warn(`${context.what} refused by the notification queue — retried later`, {
      ...(device !== undefined ? { tags: { deviceId: device } } : {}),
      meta: { ...context.meta, refused: refused.map((row) => row.id), error: sample?.error },
    })
    this.arm()
  }

  /** Shutdown: no more tries, and what is still held is said ONCE (not as a failure per row). */
  stop(): void {
    this.stopped = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (this.held.size === 0) return
    const rows = [...this.held.values()]
    this.deps.logger.warn('notification queue stopped with refused rows still held — not written', {
      meta: {
        held: rows.length,
        rows: rows.slice(0, 20).map((row) => ({
          id: row.id,
          deviceId: row.input.deviceId,
          targetId: row.input.targetId,
        })),
      },
    })
    this.deps.forget(rows.map((row) => row.id))
    this.held.clear()
  }

  private delayOf(attempt: number): number {
    return this.gaps[attempt] ?? this.gaps[this.gaps.length - 1] ?? 1_000
  }

  private hold(row: HeldRow): void {
    this.held.set(row.id, row)
    while (this.held.size > this.cap) {
      const oldest = this.held.values().next().value
      if (oldest === undefined) break
      this.held.delete(oldest.id)
      this.giveUp(oldest, 'the retry queue is full — the oldest refused row is dropped')
    }
  }

  private arm(): void {
    if (this.stopped || this.running || this.timer !== null || this.held.size === 0) return
    const nextDue = Math.min(...[...this.held.values()].map((row) => row.dueAt))
    this.timer = setTimeout(
      () => {
        this.timer = null
        void this.run()
      },
      Math.max(0, nextDue - this.now()),
    )
    this.timer.unref?.()
  }

  private async run(): Promise<void> {
    this.running = true
    try {
      const due = [...this.held.values()].filter((row) => row.dueAt <= this.now())
      const wanted: HeldRow[] = []
      for (const row of due) {
        if (this.stopped) return
        if (await this.deps.wanted(row.input)) wanted.push(row)
        else {
          this.held.delete(row.id)
          this.deps.forget([row.id])
          this.deps.logger.info(`${row.context.what} dropped — its rule is gone`, {
            tags: { deviceId: row.input.deviceId },
            meta: { id: row.id, targetId: row.input.targetId, ruleId: row.input.ruleId },
          })
        }
      }
      if (wanted.length === 0 || this.stopped) return
      const result = await this.deps.enqueue(wanted.map((row) => row.input))
      if (this.stopped) return
      for (const [index, row] of wanted.entries()) {
        const answer = result.rows[index]
        if (answer === undefined || answer.status !== 'failed') {
          this.held.delete(row.id)
          if (answer?.status === 'queued') row.context.onLanded?.(row.input)
          continue
        }
        this.missed(row, answer.error ?? 'the store refused the write')
      }
    } catch (err) {
      // A throw is a missed try like a refusal: the row waits its next gap, and is given up after the last.
      for (const row of [...this.held.values()]) {
        if (row.dueAt <= this.now()) this.missed(row, String(err))
      }
      this.deps.logger.error(
        'notification refused-row retry failed — tried again at the next gap',
        {
          meta: { error: String(err) },
        },
      )
    } finally {
      this.running = false
      this.arm()
    }
  }

  /** One try failed: wait the next gap, or give the row up after the last one. */
  private missed(row: HeldRow, error: string): void {
    row.attempt += 1
    if (row.attempt < this.gaps.length) {
      row.dueAt = this.now() + this.delayOf(row.attempt)
      return
    }
    this.held.delete(row.id)
    this.giveUp(row, error)
  }

  private giveUp(row: HeldRow, error: string): void {
    this.deps.forget([row.id])
    this.deps.logger.error(`${row.context.what} refused by the notification queue — not enqueued`, {
      tags: { deviceId: row.input.deviceId },
      meta: {
        ...row.context.meta,
        id: row.id,
        ruleId: row.input.ruleId,
        targetId: row.input.targetId,
        tries: row.attempt + 1,
        error,
      },
    })
  }
}
