/**
 * A small in-memory token bucket, per key, for the client-log ingest.
 *
 * The ingest runs in the stream-broker's own process and addons import
 * nothing from the server, so the limiter lives here. Clock-injectable; the
 * key map is bounded (the least recently used key is evicted) so it cannot grow with the
 * number of distinct callers.
 */
export interface TokenBucketOptions {
  /** Tokens a key holds when full: the burst it may spend at once. */
  readonly capacity: number
  /** Time for one token to come back. */
  readonly refillMs: number
  /** Key-map bound. Default 1000. */
  readonly maxKeys?: number
  readonly now?: () => number
}

export interface TokenBucketVerdict {
  readonly allowed: boolean
  /** Seconds until one token is back; 0 when allowed. */
  readonly retryAfterSeconds: number
}

export interface TokenBucket {
  /** Spend one token of `key`, or say when one will be available. */
  take(key: string): TokenBucketVerdict
  size(): number
}

interface BucketState {
  readonly tokens: number
  readonly updatedAt: number
}

export function createTokenBucket(options: TokenBucketOptions): TokenBucket {
  const maxKeys = options.maxKeys ?? 1000
  const now = options.now ?? Date.now
  const buckets = new Map<string, BucketState>()

  return {
    take(key: string): TokenBucketVerdict {
      const at = now()
      const previous = buckets.get(key)
      const tokens =
        previous === undefined
          ? options.capacity
          : Math.min(
              options.capacity,
              previous.tokens + Math.max(0, at - previous.updatedAt) / options.refillMs,
            )
      // Least recently used first: every take re-inserts its key at the end,
      // so the key evicted for a newcomer is the one idle the longest — never
      // the exhausted bucket of a caller that is still sending.
      buckets.delete(key)
      if (buckets.size >= maxKeys) {
        const oldest = buckets.keys().next()
        if (oldest.done !== true) buckets.delete(oldest.value)
      }
      if (tokens >= 1) {
        buckets.set(key, { tokens: tokens - 1, updatedAt: at })
        return { allowed: true, retryAfterSeconds: 0 }
      }
      buckets.set(key, { tokens, updatedAt: at })
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(((1 - tokens) * options.refillMs) / 1000)),
      }
    },
    size(): number {
      return buckets.size
    },
  }
}
