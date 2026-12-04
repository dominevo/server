/**
 * admin-verdict — whether the session is an admin, as the editor's save gate and target policy read it:
 * a read that has not answered is `pending`, a read that failed with nothing cached is `unknown`
 * (never `not-admin`: a real admin whose `auth.me` failed must not save as a user).
 */
export type AdminVerdict = 'pending' | 'admin' | 'not-admin' | 'unknown'

/** The slice of the `auth.me` read a verdict is taken from. */
export interface AdminVerdictSource {
  readonly pending: boolean
  readonly failed: boolean
  readonly isAdmin: boolean | undefined
}

export function adminVerdictFrom(source: AdminVerdictSource): AdminVerdict {
  if (source.pending) return 'pending'
  if (source.isAdmin === undefined) return source.failed ? 'unknown' : 'not-admin'
  return source.isAdmin ? 'admin' : 'not-admin'
}
