/**
 * WHO OPERATED THE LOCK for ONE state edge (planning#1234) - the reading a notification rule and
 * an automation share, so they cannot disagree on what "current" means.
 *
 * A lock names who acted on it in the slice's `lastOperation`, which can arrive in a SEPARATE
 * patch from the state edge (Matter reports the bolt moving and the operation that moved it as
 * two attribute reports). An operation is believed only when it explains THIS edge: it leads to
 * the state the slice shows and sits within {@link LOCK_OPERATION_WINDOW_MS} of the event. An
 * older operation is never read as the cause of a later edge. Pure and RN-safe.
 */
import type { DevicePrincipal } from '../audit/device-principal.js'
import { LockOperationSchema } from '../capabilities/lock-control.cap.js'
import { lockOperationAgreesWithState } from './lock-principal-match.js'

/** How far the reported operation may sit from the event it explains. */
export const LOCK_OPERATION_WINDOW_MS = 10_000

/**
 * - `current`: the slice's operation explains this edge.
 * - `stale`: it names an operation that does not explain it - the report that would may follow.
 * - `unreported`: no `lastOperation` at all - the provider cannot tell, nothing to wait for.
 */
export type LockOperationFreshness = 'current' | 'stale' | 'unreported'

export interface LockOperationReading {
  readonly freshness: LockOperationFreshness
  /** Who the lock named; `null` unless `freshness` is `current`. */
  readonly principal: DevicePrincipal | null
}

function field(value: Readonly<Record<string, unknown>>, name: string): unknown {
  return Object.entries(value).find(([key]) => key === name)?.[1]
}

export function readLockOperation(
  value: Readonly<Record<string, unknown>> | null,
  eventTs: number,
): LockOperationReading {
  if (value === null) return { freshness: 'unreported', principal: null }
  const raw = field(value, 'lastOperation')
  if (raw === undefined) return { freshness: 'unreported', principal: null }
  const parsed = LockOperationSchema.safeParse(raw)
  const state = field(value, 'state')
  if (
    !parsed.success ||
    typeof state !== 'string' ||
    Math.abs(parsed.data.at - eventTs) > LOCK_OPERATION_WINDOW_MS ||
    !lockOperationAgreesWithState(parsed.data.operation, state)
  ) {
    return { freshness: 'stale', principal: null }
  }
  return { freshness: 'current', principal: parsed.data.principal }
}
