/** How many messages one bucket takes in a row before a post is refused. */
export const BUCKET_SEND_BURST = 5
/** One more message is allowed every this many ms. */
export const BUCKET_SEND_REFILL_MS = 6_000

/** `retryAfterMs` is how long until the next post is allowed. */
export type BucketSendAdmission =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterMs: number }

interface Tokens {
  readonly tokens: number
  readonly at: number
}

/**
 * A token bucket per notification bucket for `sendMessage`: an integration with a leaked token
 * cannot flood every phone of a bucket. Keyed by the bucket, not the caller, because the phones
 * are what the limit protects. In memory: a restart gives the burst back.
 */
export class BucketSendLimiter {
  private readonly buckets = new Map<string, Tokens>()

  admit(bucketId: string, now: number): BucketSendAdmission {
    const previous = this.buckets.get(bucketId) ?? { tokens: BUCKET_SEND_BURST, at: now }
    const elapsed = Math.max(0, now - previous.at)
    const tokens = Math.min(BUCKET_SEND_BURST, previous.tokens + elapsed / BUCKET_SEND_REFILL_MS)
    if (tokens < 1) {
      this.buckets.set(bucketId, { tokens, at: now })
      return { allowed: false, retryAfterMs: Math.ceil((1 - tokens) * BUCKET_SEND_REFILL_MS) }
    }
    this.buckets.set(bucketId, { tokens: tokens - 1, at: now })
    return { allowed: true }
  }

  forget(bucketId: string): void {
    this.buckets.delete(bucketId)
  }
}
