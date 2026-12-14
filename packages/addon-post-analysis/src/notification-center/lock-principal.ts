/**
 * WHO OPERATED THE LOCK, as a rule subject sees it (planning#1234).
 *
 * A lock names who acted on it in the slice's `lastOperation`, which can arrive in a SEPARATE
 * patch from the state edge a rule is evaluated on (Matter reports the bolt moving and the
 * operation that moved it as two attribute reports). So an operation is believed only when it
 * explains THIS edge: it leads to the state the slice shows and sits within
 * {@link LOCK_OPERATION_WINDOW_MS} of the event. An older operation is never read as the cause
 * of a later edge - "only Alice" must not fire on a stale Alice.
 *
 * Pure and RN-safe; the intake settle (`pipeline-analytics/services/lock-operation-settle.ts`)
 * and the rule subject read the same function, so they cannot disagree on "current".
 */
import {
  type DevicePrincipal,
  LockOperationSchema,
  lockOperationAgreesWithState,
} from '@dominevo/types'

/** The sensor kind of a lock (`lock-control`'s event kind). */
export const LOCK_SENSOR_KIND = 'lock'

/** How far the reported operation may sit from the event it explains. */
export const LOCK_OPERATION_WINDOW_MS = 10_000

/**
 * - `current`: the slice's operation explains this edge.
 * - `stale`: the slice names an operation (or knows it has none) that does not explain it - the
 *   report that would may still be on its way.
 * - `unreported`: the slice has no `lastOperation` at all - the provider cannot tell, so there is
 *   nothing to wait for.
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

/**
 * The principal a lock rule judges: `undefined` for any other kind (the subject is not a lock),
 * `null` when nobody is named - no operation, a stale one, or an operation with no principal.
 */
export function lockPrincipalOf(
  kind: string,
  value: Readonly<Record<string, unknown>> | null,
  eventTs: number,
): DevicePrincipal | null | undefined {
  if (kind.trim().toLowerCase() !== LOCK_SENSOR_KIND) return undefined
  return readLockOperation(value, eventTs).principal
}
