/**
 * When a quota that is over is asked about again (planning#1699). Pure, and read by the hub and by
 * the app: an account the hub tries again is never shown as blocked.
 */

/** A quota whose end nobody told is tried again after this long. */
export const RETRY_QUOTA_AFTER_MS = 60 * 60_000

export interface QuotaOver {
  /** Since when it is over; `null` = not known. */
  readonly since: number | null
  /** The end the service named; `null` = it named none. */
  readonly until: number | null
}

/** From when it is not held to be over any more; `null` = nothing says when. */
export function quotaEndOf({ since, until }: QuotaOver): number | null {
  if (until !== null) return until
  return since === null ? null : since + RETRY_QUOTA_AFTER_MS
}
