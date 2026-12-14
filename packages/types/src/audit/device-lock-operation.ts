import { z } from 'zod'
import { LockOperationSchema } from '../capabilities/lock-control.cap.js'
import { DevicePrincipalSchema } from './device-principal.js'

/**
 * One operation a lock reported about itself (planning#1234), kept by device-history
 * for EVERY provider whenever the slice's `lastOperation.at` advances. It is what a
 * history row names a user from (a provider with no event fires has nothing else) and
 * where the rule editor's "who has operated this lock" list comes from.
 *
 * `id` is `${deviceId}:${at}`: the write is idempotent, so a lock that re-reports the
 * same operation after a restart rewrites its own row and adds none.
 */
export const DeviceLockOperationSchema = z.object({
  id: z.string(),
  deviceId: z.number().int(),
  /** When the lock says it happened (the slice's `lastOperation.at`). */
  at: z.number(),
  operation: LockOperationSchema.shape.operation,
  /** Who the lock says did it; `null` when it named nobody. */
  principal: DevicePrincipalSchema.nullable(),
})
export type DeviceLockOperation = z.infer<typeof DeviceLockOperationSchema>

/** One user the lock has been seen to name, for the rule editor's picker. */
export const LockPrincipalSummarySchema = z.object({
  name: z.string().nullable(),
  userRef: z.string().nullable(),
  /** The way this user last operated the lock. */
  method: DevicePrincipalSchema.shape.method,
  /** When the lock last named this user. */
  lastAt: z.number(),
})
export type LockPrincipalSummary = z.infer<typeof LockPrincipalSummarySchema>
