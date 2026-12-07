/**
 * The per-account failure limiter, as the user manager needs it.
 *
 * The hub's auth router owns the limiter (`accountFailures`, the same bucket the login legs
 * peek and count). A password re-check inside the user manager (the break-glass move) has to
 * spend and honour that same bucket, so the router installs a guard here and the manager reads
 * it at call time. The slot is process-global (`Symbol.for`) so every bundled copy of this module
 * agrees on it, like the hub-internal surface (`user-management-internal.ts`). No guard
 * installed (a spec, a process without the router): nothing is limited.
 */

import { userError } from '@dominevo/types'

export interface AccountFailureGuard {
  /** Throws when `account` already failed too often; call it BEFORE checking the secret. */
  assertNotLocked(account: string): void
  /** Counts one wrong secret against `account`. */
  recordFailure(account: string): void
}

const ACCOUNT_FAILURE_GUARD: unique symbol = Symbol.for('dominevo.auth.account-failure-guard')

function isGuard(value: unknown): value is AccountFailureGuard {
  return (
    typeof value === 'object' &&
    value !== null &&
    'assertNotLocked' in value &&
    typeof value.assertNotLocked === 'function' &&
    'recordFailure' in value &&
    typeof value.recordFailure === 'function'
  )
}

/** Installs the process-wide guard (the router at construction); `null` removes it. */
export function setAccountFailureGuard(guard: AccountFailureGuard | null): void {
  Reflect.set(globalThis, ACCOUNT_FAILURE_GUARD, guard)
}

export function getAccountFailureGuard(): AccountFailureGuard | null {
  const value: unknown = Reflect.get(globalThis, ACCOUNT_FAILURE_GUARD)
  return isGuard(value) ? value : null
}

/**
 * The installed guard, or a refusal: a password re-check that cannot be limited must not run
 * (fail closed). `onMissing` lets the caller log the refusal.
 */
export function requireAccountFailureGuard(onMissing: () => void): AccountFailureGuard {
  const guard = getAccountFailureGuard()
  if (guard !== null) return guard
  onMissing()
  throw userError(
    'auth.reauth-limiter-unavailable',
    undefined,
    'Password re-checks are unavailable: the sign-in limiter is not installed',
  )
}
