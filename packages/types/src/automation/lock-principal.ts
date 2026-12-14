/**
 * The principal filter of a `device-becomes` leaf on a lock (planning#1234 P4): "when the front
 * door unlocks, only if Alice did it". The same matcher the notification rules use; the same
 * fail-closed stance - a lock that named nobody never passes a user filter.
 *
 * The lock's operation can land a moment after its state edge, so the principal is read with a
 * bounded wait ({@link AWAIT_LOCK_PRINCIPAL_BOUND_MS}) and never guessed: past the bound it is
 * `null`, which `lockUserMatches` refuses and `lockMethodMatches` reads as `unknown`.
 */
import type { DevicePrincipal } from '../audit/device-principal.js'
import { readLockOperation } from '../notification/lock-operation-read.js'
import {
  type LockPrincipalFilter,
  lockMethodMatches,
  lockUserMatches,
} from '../notification/lock-principal-match.js'

export const AWAIT_LOCK_PRINCIPAL_BOUND_MS = 2_000
export const AWAIT_LOCK_PRINCIPAL_POLL_MS = 100

export interface AwaitLockPrincipalPorts {
  /** The lock's `lock-control` slice; `null` when the read failed. */
  readonly readSlice: () => Promise<Readonly<Record<string, unknown>> | null>
  readonly sleep: (ms: number) => Promise<void>
  readonly now: () => number
}

/** Who operated the lock for the edge at `eventTs`; `null` = nobody was named in time. */
export async function awaitLockPrincipal(
  ports: AwaitLockPrincipalPorts,
  eventTs: number,
): Promise<DevicePrincipal | null> {
  const startedAt = ports.now()
  for (;;) {
    const reading = readLockOperation(await ports.readSlice(), eventTs)
    if (reading.freshness === 'current') return reading.principal
    if (reading.freshness === 'unreported') return null
    if (ports.now() - startedAt >= AWAIT_LOCK_PRINCIPAL_BOUND_MS) return null
    await ports.sleep(AWAIT_LOCK_PRINCIPAL_POLL_MS)
  }
}

/** Does the principal satisfy the leaf's filter? Both parts must hold when both are named. */
export function lockPrincipalPasses(
  filter: LockPrincipalFilter,
  deviceId: number,
  principal: DevicePrincipal | null,
): boolean {
  if (filter.users !== undefined && !lockUserMatches(principal, deviceId, filter.users))
    return false
  if (filter.methods !== undefined && !lockMethodMatches(principal, filter.methods)) return false
  return true
}

export interface LockPrincipalVars {
  readonly principalName: string
  readonly principalMethod: string
  readonly principalUserRef: string
}

/** What the run sees as `{{vars.principalName}}` etc.; empty strings when nobody was named. */
export function lockPrincipalVarsOf(principal: DevicePrincipal | null): LockPrincipalVars {
  return {
    principalName: principal?.name ?? '',
    principalMethod: principal?.method ?? '',
    principalUserRef: principal?.userRef ?? '',
  }
}
