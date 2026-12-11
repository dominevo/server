/** How many self test pushes one user may send to one device in a row. */
export const SELF_TEST_PUSH_BURST = 3
/** One more self test push is allowed every this many ms. */
export const SELF_TEST_PUSH_REFILL_MS = 10_000

/** `retryAfterMs` is how long until the next send is allowed. */
export type SelfTestAdmission =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterMs: number }

interface Bucket {
  readonly tokens: number
  readonly at: number
}

/**
 * A token bucket per (user, device) for the owner's test push: a burst of
 * `SELF_TEST_PUSH_BURST`, refilled one per `SELF_TEST_PUSH_REFILL_MS`. In memory: a restart
 * forgets it, which only gives the burst back.
 */
export class SelfTestLimiter {
  private readonly buckets = new Map<string, Bucket>()

  /** Spend one send of this user on this device, or say how long to wait. */
  admit(userId: string, deviceId: number, now: number): SelfTestAdmission {
    const key = `${deviceId}:${userId}`
    const previous = this.buckets.get(key) ?? {
      tokens: SELF_TEST_PUSH_BURST,
      at: now,
    }
    const elapsed = Math.max(0, now - previous.at)
    const tokens = Math.min(
      SELF_TEST_PUSH_BURST,
      previous.tokens + elapsed / SELF_TEST_PUSH_REFILL_MS,
    )
    if (tokens < 1) {
      this.buckets.set(key, { tokens, at: now })
      return {
        allowed: false,
        retryAfterMs: Math.ceil((1 - tokens) * SELF_TEST_PUSH_REFILL_MS),
      }
    }
    this.buckets.set(key, { tokens: tokens - 1, at: now })
    return { allowed: true }
  }

  /** Forget a removed device. */
  forget(deviceId: number): void {
    for (const key of this.buckets.keys()) {
      if (key.startsWith(`${deviceId}:`)) this.buckets.delete(key)
    }
  }
}
