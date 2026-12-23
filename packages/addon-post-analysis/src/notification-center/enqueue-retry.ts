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

/** One window of one rule, as that rule READS now: an edit of the rule changes `version`. */
export interface EnqueueRetryKey {
  readonly ruleId: string
  readonly version: string
  readonly window: string
}

/**
 * The key of a rule's window. `version` is the rule as it is now, so rows built from an older
 * revision (old text, old targets) are never sent after an edit, and the counter starts again.
 */
export function enqueueRetryKey(
  rule: { readonly id: string },
  window: number | string,
): EnqueueRetryKey {
  return { ruleId: rule.id, version: JSON.stringify(rule), window: String(window) }
}

interface RuleRetries {
  readonly version: string
  readonly windows: Map<string, RetryEntry>
}

/**
 * The bounded retry every window producer shares (planning#1505). `NcOutbox.enqueue` says per row
 * whether the store kept it; a producer that stamps its window "generated" on a failure loses the
 * digest and logs that it was delivered. A failed window is retried one tick at a time, ten times.
 *
 * The built rows are held with the entry, so a producer whose rows cost something (a timelapse
 * render, a summary mosaic) retries the enqueue alone instead of rendering again. What is held
 * belongs to the rule AS IT WAS: an edited rule, a removed or a disabled one (`retain`) loses it.
 */
export class EnqueueRetry {
  private readonly rules = new Map<string, RuleRetries>()

  /** The bucket of a rule at this version; a bucket of another version is dropped on the way. */
  private bucketOf(key: EnqueueRetryKey, create: boolean): RuleRetries | undefined {
    const found = this.rules.get(key.ruleId)
    if (found !== undefined && found.version === key.version) return found
    this.rules.delete(key.ruleId)
    if (!create) return undefined
    const fresh: RuleRetries = { version: key.version, windows: new Map() }
    this.rules.set(key.ruleId, fresh)
    return fresh
  }

  /** The rows held for a window whose enqueue failed earlier, or `undefined`. */
  held(key: EnqueueRetryKey): readonly NcOutboxEnqueueInput[] | undefined {
    return this.bucketOf(key, false)?.windows.get(key.window)?.held
  }

  /** Forget everything a rule holds: a fresh build supersedes rows held for an older window. */
  forget(ruleId: string): void {
    this.rules.delete(ruleId)
  }

  /** Keep only the rules still live (present and enabled); every other rule's rows are dropped. */
  retain(liveRuleIds: Iterable<string>): void {
    const live = new Set(liveRuleIds)
    for (const ruleId of [...this.rules.keys()]) if (!live.has(ruleId)) this.rules.delete(ruleId)
  }

  /** Judge one attempt. Logs the failure (and the give-up) itself; `deviceId` tags both. */
  settle(
    key: EnqueueRetryKey,
    rows: readonly NcOutboxEnqueueInput[],
    result: NcEnqueueResult,
    logger: EnqueueRetryLogger,
    deviceId: number | undefined,
    meta: Record<string, unknown>,
  ): EnqueueSettle {
    const failed = failedRows(result)
    if (failed.length === 0) {
      this.bucketOf(key, false)?.windows.delete(key.window)
      return { done: true, gaveUp: false }
    }
    const bucket = this.bucketOf(key, true)
    const tries = (bucket?.windows.get(key.window)?.tries ?? 0) + 1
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
      bucket?.windows.delete(key.window)
      logger.error('window enqueue failed every try — the window is settled UNDELIVERED', ctx)
      return { done: true, gaveUp: true }
    }
    bucket?.windows.set(key.window, { tries, held: rows })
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

/** What {@link retryRefusedInBackground} needs to say and do about the rows it takes over. */
export interface BackgroundRetry {
  readonly enqueue: (inputs: readonly NcOutboxEnqueueInput[]) => Promise<NcEnqueueResult>
  readonly inputs: readonly NcOutboxEnqueueInput[]
  /** The first attempt, already made by the caller. */
  readonly first: NcEnqueueResult
  readonly logger: EnqueueRetryLogger
  readonly deviceId: number
  /** The line's subject, e.g. `notification row`. */
  readonly what: string
  readonly meta: Record<string, unknown>
  /** Rows the later attempts stored (not the first attempt's). */
  readonly onLanded?: (inserted: number) => void
  readonly delayMs?: number
}

/**
 * For a caller that sits on the serialized evaluation chain: the first attempt is the caller's own,
 * and the rows it was refused are offered again OFF the chain — a store hiccup must not hold up the
 * evaluation of every other rule and event behind it. Nothing is promised to a later event: a row
 * the store refused is written again only here. Resolves when the retries are over (a test awaits
 * it; production does not). Never throws.
 */
export function retryRefusedInBackground(retry: BackgroundRetry): Promise<void> {
  const refusedAt = retry.first.rows.flatMap((row, index) =>
    row.status === 'failed' ? [index] : [],
  )
  if (refusedAt.length === 0) return Promise.resolve()
  const refused = retry.first.rows.filter((row) => row.status === 'failed')
  retry.logger.warn(`${retry.what} refused by the notification queue — retried in the background`, {
    tags: { deviceId: retry.deviceId },
    meta: { ...retry.meta, refused: refused.map((row) => row.id), error: refused[0]?.error },
  })
  const owed = refusedAt.flatMap((index) => {
    const input = retry.inputs[index]
    return input === undefined ? [] : [input]
  })
  const run = async (): Promise<void> => {
    await new Promise<void>((resolve) =>
      setTimeout(resolve, retry.delayMs ?? IN_PASS_ENQUEUE_DELAY_MS),
    )
    const final = await enqueueRetrying(retry.enqueue, owed, retry.delayMs)
    if (final.inserted > 0) retry.onLanded?.(final.inserted)
    const still = failedRows(final)
    if (still.length > 0) {
      retry.logger.error(`${retry.what} refused by the notification queue — not enqueued`, {
        tags: { deviceId: retry.deviceId },
        meta: { ...retry.meta, refused: still.map((row) => row.id), error: still[0]?.error },
      })
    }
  }
  return run().catch((err: unknown) => {
    retry.logger.error(`${retry.what} could not be retried`, {
      tags: { deviceId: retry.deviceId },
      meta: { ...retry.meta, error: String(err) },
    })
  })
}
