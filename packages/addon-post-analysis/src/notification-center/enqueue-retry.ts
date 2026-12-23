import type { IScopedLogger } from '@dominevo/types'
import { type NcEnqueueResult, failedRows } from './enqueue-result.js'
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

/** A held window nobody retried for this long is given up: its tick no longer reaches it. */
export const ENQUEUE_HELD_MAX_AGE_MS = 60 * 60_000

interface RetryEntry {
  tries: number
  /** When the window first failed. */
  firstAt: number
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

  constructor(private readonly now: () => number = (): number => Date.now()) {}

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

  /**
   * Keep only the rules still live (present and enabled); every other rule's rows are dropped.
   * A window held longer than {@link ENQUEUE_HELD_MAX_AGE_MS} is given up with an error: its
   * producer no longer reaches it (the lookback moved on), so it would never be retried.
   */
  retain(liveRuleIds: Iterable<string>, logger?: EnqueueRetryLogger): void {
    const live = new Set(liveRuleIds)
    const now = this.now()
    for (const [ruleId, bucket] of [...this.rules.entries()]) {
      if (!live.has(ruleId)) {
        this.rules.delete(ruleId)
        continue
      }
      for (const [window, entry] of [...bucket.windows.entries()]) {
        if (now - entry.firstAt <= ENQUEUE_HELD_MAX_AGE_MS) continue
        bucket.windows.delete(window)
        logger?.error('window enqueue abandoned — its rows were held too long, never delivered', {
          meta: { ruleId, window, tries: entry.tries, heldMs: now - entry.firstAt },
        })
      }
    }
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
    bucket?.windows.set(key.window, {
      tries,
      firstAt: bucket?.windows.get(key.window)?.firstAt ?? this.now(),
      held: rows,
    })
    logger.warn('window enqueue failed — the window stays owed, tried again next tick', ctx)
    return { done: false, gaveUp: false }
  }
}
