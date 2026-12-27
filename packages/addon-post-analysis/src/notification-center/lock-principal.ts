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
 * The reading itself is shared with the automations (`readLockOperation` in `@dominevo/types`);
 * this file adds the rule subject's view of it. The intake settle (`pipeline-analytics/services/lock-operation-settle.ts`)
 * and the rule subject read the same function, so they cannot disagree on "current".
 */
import { type DevicePrincipal, EventFireSchema, readLockOperation } from '@dominevo/types'

/** The sensor kind of a lock (`lock-control`'s event kind). */
export const LOCK_SENSOR_KIND = 'lock'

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

const FirePrincipalSchema = EventFireSchema.pick({ principal: true })

/** Who a device names as the cause of the event it sent, or `null` when it names nobody. */
export function eventPrincipalOf(
  value: Readonly<Record<string, unknown>> | null,
): DevicePrincipal | null {
  const fire = FirePrincipalSchema.safeParse(value?.['lastEvent'])
  return fire.success ? (fire.data.principal ?? null) : null
}
