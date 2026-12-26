/**
 * chat-limit — which of the hub's two limits was reached, and when it starts again (planning#1563). Pure.
 *
 * The hub names the limit in its answer (`limit`), the viewer hands on only how long it lasts. That says the same: the
 * limit of a minute never lasts longer than one, and the other one lasts until the day ends, at midnight UTC. In the
 * last minute of that day the two look alike, and "less than a minute" is then true of both.
 */
export type ReachedLimit =
  | { readonly kind: 'minute'; readonly startsAgainAt: number }
  | { readonly kind: 'day'; readonly startsAgainAt: number }
  /** Nobody said how long it lasts: the model of the device, or something between the app and the hub. */
  | { readonly kind: 'unknown' }

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

/** `now`: when the answer came (epoch ms). */
export function reachedLimit(retryAfterMs: number | null, now: number): ReachedLimit {
  if (retryAfterMs === null) return { kind: 'unknown' }
  const startsAgainAt = now + retryAfterMs
  if (retryAfterMs <= MINUTE_MS) return { kind: 'minute', startsAgainAt }
  // The midnight itself: the sum is late by the way the answer travelled, and off by what the clock here is.
  return { kind: 'day', startsAgainAt: Math.round(startsAgainAt / DAY_MS) * DAY_MS }
}
