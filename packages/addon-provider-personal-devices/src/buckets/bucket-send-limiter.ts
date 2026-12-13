/** How many messages one bucket takes in a row before a post is refused. */
export const BUCKET_SEND_BURST = 5
/** One more message is allowed every this many ms. */
export const BUCKET_SEND_REFILL_MS = 6_000
/** How many messages one sender may post, across every bucket, in a row. */
export const SENDER_SEND_BURST = 20
/** One more message is allowed to a sender every this many ms. */
export const SENDER_SEND_REFILL_MS = 3_000

export interface BucketSendLimits {
  readonly burst: number
  readonly refillMs: number
}

/** `retryAfterMs` is how long until the next post is allowed. */
export type BucketSendAdmission =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterMs: number }

interface Tokens {
  readonly tokens: number
  readonly at: number
}

/**
 * A token bucket per key for `sendMessage`: an integration with a leaked token cannot flood the
 * phones. One instance is keyed by the notification bucket (the phones are what the limit
 * protects), another by the sender (one token cannot spread its flood over many buckets). In
 * memory: a restart gives the burst back.
 */
export class BucketSendLimiter {
  private readonly buckets = new Map<string, Tokens>()

  constructor(
    private readonly limits: BucketSendLimits = {
      burst: BUCKET_SEND_BURST,
      refillMs: BUCKET_SEND_REFILL_MS,
    },
  ) {}

  admit(bucketId: string, now: number): BucketSendAdmission {
    const previous = this.buckets.get(bucketId) ?? {
      tokens: this.limits.burst,
      at: now,
    }
    const elapsed = Math.max(0, now - previous.at)
    const tokens = Math.min(this.limits.burst, previous.tokens + elapsed / this.limits.refillMs)
    if (tokens < 1) {
      this.buckets.set(bucketId, { tokens, at: now })
      return {
        allowed: false,
        retryAfterMs: Math.ceil((1 - tokens) * this.limits.refillMs),
      }
    }
    this.buckets.set(bucketId, { tokens: tokens - 1, at: now })
    return { allowed: true }
  }

  forget(bucketId: string): void {
    this.buckets.delete(bucketId)
  }
}
