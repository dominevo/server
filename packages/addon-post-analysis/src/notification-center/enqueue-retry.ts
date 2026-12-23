import type { IScopedLogger } from '@dominevo/types'
import { type NcEnqueueResult, type NcEnqueueRowResult, failedRows } from './enqueue-result.js'
import type { NcOutboxEnqueueInput } from './outbox.js'

/** One try per producer tick: after this many failures the window is settled and said so. */
export const ENQUEUE_MAX_TRIES = 10

/** The two levels the retry reports through. */
export type EnqueueRetryLogger = Pick<IScopedLogger, 'warn' | 'error'>

/** What a producer does after one enqueue attempt of a window. */
export type EnqueueSettle =
  /** Every row is stored (queued or already there): mark the window generated. */
  | { readonly done: true; readonly gaveUp: false }
  /** A row failed and tries remain: do NOT mark, the next tick tries again. */
  | { readonly done: false; readonly gaveUp: false }
  /** A row failed ten times: mark the window generated, the error is already logged. */
  | { readonly done: true; readonly gaveUp: true }

interface RetryEntry {
  tries: number
  held: readonly NcOutboxEnqueueInput[]
}

/**
 * The bounded retry every window producer shares (planning#1505). `NcOutbox.enqueue` says per row
 * whether the store kept it; a producer that stamps its window "generated" on a failure loses the
 * digest and logs that it was delivered. A failed window is retried one tick at a time, ten times.
 *
 * The built rows are held with the entry, so a producer whose rows cost something (a timelapse
 * render, a summary mosaic) retries the enqueue alone instead of rendering again.
 */
export class EnqueueRetry {
  private readonly entries = new Map<string, RetryEntry>()

  /** The rows held for a window whose enqueue failed earlier, or `undefined`. */
  held(key: string): readonly NcOutboxEnqueueInput[] | undefined {
    return this.entries.get(key)?.held
  }

  /** Forget every window of a rule: a fresh build supersedes rows held for an older window. */
  dropPrefix(prefix: string): void {
    for (const key of this.entries.keys()) if (key.startsWith(prefix)) this.entries.delete(key)
  }

  /** Judge one attempt. Logs the failure (and the give-up) itself; `deviceId` tags both. */
  settle(
    key: string,
    rows: readonly NcOutboxEnqueueInput[],
    result: NcEnqueueResult,
    logger: EnqueueRetryLogger,
    deviceId: number | undefined,
    meta: Record<string, unknown>,
  ): EnqueueSettle {
    const failed = failedRows(result)
    if (failed.length === 0) {
      this.entries.delete(key)
      return { done: true, gaveUp: false }
    }
    const tries = (this.entries.get(key)?.tries ?? 0) + 1
    const ctx = {
      ...(deviceId !== undefined ? { tags: { deviceId } } : {}),
      meta: {
        ...meta,
        tries,
        maxTries: ENQUEUE_MAX_TRIES,
        failedIds: failed.map((row) => row.id),
        error: failed[0]?.error,
      },
    }
    if (tries >= ENQUEUE_MAX_TRIES) {
      this.entries.delete(key)
      logger.error('window enqueue failed every try — the window is settled UNDELIVERED', ctx)
      return { done: true, gaveUp: true }
    }
    this.entries.set(key, { tries, held: rows })
    logger.warn('window enqueue failed — the window stays owed, tried again next tick', ctx)
    return { done: false, gaveUp: false }
  }
}

/** The tries and spacing of {@link enqueueRetrying}: a moment's hiccup of the store, not an outage. */
export const IN_PASS_ENQUEUE_TRIES = 3
export const IN_PASS_ENQUEUE_DELAY_MS = 250

/**
 * For a caller with no tick to come back on (a grouped window already out of its buffer, an
 * alarm announcement): the refused rows are offered again, a few times, a moment apart. Rows
 * already stored answer `duplicate`, so nothing goes out twice. Answers one entry per input,
 * the LAST answer for each.
 */
export async function enqueueRetrying(
  enqueue: (inputs: readonly NcOutboxEnqueueInput[]) => Promise<NcEnqueueResult>,
  inputs: readonly NcOutboxEnqueueInput[],
  delayMs: number = IN_PASS_ENQUEUE_DELAY_MS,
): Promise<NcEnqueueResult> {
  const first = await enqueue(inputs)
  const rows: NcEnqueueRowResult[] = [...first.rows]
  let inserted = first.inserted
  for (let attempt = 1; attempt < IN_PASS_ENQUEUE_TRIES; attempt += 1) {
    const refused = rows.flatMap((row, index) => (row.status === 'failed' ? [index] : []))
    if (refused.length === 0) break
    await new Promise<void>((resolve) => setTimeout(resolve, delayMs))
    const again = await enqueue(refused.flatMap((index) => (inputs[index] ? [inputs[index]] : [])))
    inserted += again.inserted
    refused.forEach((index, at) => {
      const row = again.rows[at]
      if (row !== undefined) rows[index] = row
    })
  }
  return { inserted, rows }
}
