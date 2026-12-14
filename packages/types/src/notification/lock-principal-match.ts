/**
 * WHO OPERATED A LOCK, as a condition (planning#1234 P4).
 *
 * A lock reports who acted on it as a `DevicePrincipal` (`audit/device-principal.ts`).
 * A notification rule and an automation both want to say "only when Alice" or "only a
 * keypad": this file is the ONE matcher, so the two never disagree on what a name
 * is. Pure and RN-safe.
 *
 * The NAME is the key every provider shares - a Home Assistant lock never has a
 * `userRef`. A `ref` (the lock's own slot on ONE device) is stricter and is offered
 * where the slot is known. Both are optional, at least one is required.
 *
 * Absent principal = nobody was named: a user condition then FAILS (closed - "only
 * Alice" must never become "anyone"), and a method condition reads it as `unknown`.
 */
import { z } from 'zod'
import {
  type DevicePrincipal,
  type DevicePrincipalMethod,
  DevicePrincipalMethodSchema,
} from '../audit/device-principal.js'

export const LockUserMatchSchema = z
  .object({
    /** The user's name as the lock reports it; compared trimmed and case-insensitive. */
    name: z.string().min(1).optional(),
    /** The lock's own slot on one device - the only form that survives a rename. */
    ref: z.object({ deviceId: z.number().int(), userRef: z.string().min(1) }).optional(),
  })
  .refine((match) => match.name !== undefined || match.ref !== undefined, {
    message: 'a lock user match names a user or a slot',
  })
export type LockUserMatch = z.infer<typeof LockUserMatchSchema>

export const LockPrincipalFilterSchema = z.object({
  users: z.array(LockUserMatchSchema).min(1).optional(),
  methods: z.array(DevicePrincipalMethodSchema).min(1).optional(),
})
export type LockPrincipalFilter = z.infer<typeof LockPrincipalFilterSchema>

function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

/**
 * Does the principal match ANY of the users? `null` (nobody named) matches none.
 * `sourceDeviceId` is the lock the operation happened on, for a `ref` match.
 */
export function lockUserMatches(
  principal: DevicePrincipal | null,
  sourceDeviceId: number,
  users: readonly LockUserMatch[],
): boolean {
  if (principal === null) return false
  return users.some((user) => {
    if (user.ref !== undefined) {
      return (
        user.ref.deviceId === sourceDeviceId &&
        principal.userRef !== null &&
        principal.userRef === user.ref.userRef
      )
    }
    return user.name !== undefined && principal.name !== null && sameName(principal.name, user.name)
  })
}

/** Does the principal's method belong to the set? A missing principal reads as `unknown`. */
export function lockMethodMatches(
  principal: DevicePrincipal | null,
  methods: readonly DevicePrincipalMethod[],
): boolean {
  const method: DevicePrincipalMethod = principal === null ? 'unknown' : principal.method
  return methods.includes(method)
}

/** Both conditions are offered only when the rule names the `lock` sensor kind. */
export function lockPrincipalOffered(sensorKinds: readonly string[] | undefined): boolean {
  return (
    sensorKinds !== undefined && sensorKinds.some((kind) => kind.trim().toLowerCase() === 'lock')
  )
}

/** The lock states an operation can leave the bolt in. */
const STATES_AFTER: Readonly<Record<string, readonly string[]>> = {
  lock: ['locked', 'locking'],
  unlock: ['unlocked', 'unlocking', 'door-open'],
  unbolt: ['unlocked', 'unlocking', 'door-open'],
  unlatch: ['unlocked', 'unlocking', 'door-open'],
}

/**
 * Does the operation the lock reported explain this state edge? An `unknown` operation agrees
 * with any edge (the lock said something happened and not what); a named one must lead to the
 * state, so a stale `lock` is never read as the cause of an unlock.
 */
export function lockOperationAgreesWithState(operation: string, state: string): boolean {
  const states = STATES_AFTER[operation]
  return states === undefined ? operation === 'unknown' : states.includes(state)
}
