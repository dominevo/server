/**
 * The pure half of the guest-access reconcile: given a grant and the time, what must be done.
 * No clock, no lock, no store - the pass in `reconciler.ts` reads the state and applies this,
 * so a missed tick or a restart never changes the outcome (D49).
 */
import type { GuestGrant } from '@dominevo/types'

export type GuestAction = { readonly kind: 'enable' } | { readonly kind: 'revoke' }

/** First retry after one minute, doubling, never slower than this. */
export const REVOKE_BACKOFF_BASE_MS: number = 60_000
export const REVOKE_BACKOFF_MAX_MS: number = 15 * 60_000
/** A revoke still failing after this many attempts raises an alert. */
export const REVOKE_ALERT_AFTER_ATTEMPTS: number = 3

/** The wait after the `attempts`-th failed revoke (1-based). */
export function backoffMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1)
  return Math.min(REVOKE_BACKOFF_BASE_MS * 2 ** exponent, REVOKE_BACKOFF_MAX_MS)
}

/** The one thing to do for a grant now, or `null` when it is not due. */
export function decideGrant(grant: GuestGrant, now: number): GuestAction | null {
  switch (grant.state) {
    case 'scheduled':
      if (now >= grant.endsAt) return { kind: 'revoke' }
      return now >= grant.startsAt ? { kind: 'enable' } : null
    case 'active':
      return now >= grant.endsAt ? { kind: 'revoke' } : null
    case 'revoke-pending':
      return now >= (grant.nextRevokeAt ?? 0) ? { kind: 'revoke' } : null
    case 'failed':
      // Refused for now. Before the end that is final; past it the user must still go.
      return now >= grant.endsAt && now >= (grant.nextRevokeAt ?? 0) ? { kind: 'revoke' } : null
    case 'revoked':
      return null
  }
}
