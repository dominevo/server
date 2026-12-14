import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { LockCredentialsRefusalSchema } from './lock-credentials.cap.js'

/**
 * Temporary guest PINs for a lock (planning#1234, D1182).
 *
 * - Dominevo is ALWAYS the expiry authority: a reconcile pass (at boot and every minute)
 *   reads the persisted grants and decides, it never trusts a timer. A schedule on the
 *   lock itself would only be a backstop.
 * - The PIN is written to the lock at create time, on a DISABLED user, and goes nowhere
 *   else: a grant never holds it, and neither do the logs, an event or a return value.
 * - The user is enabled when the grant starts; at its end the user is disabled, its
 *   credential cleared and the user deleted. A lock that cannot be reached at that moment
 *   leaves the grant `revoke-pending`: it is retried when the lock comes back and on a
 *   capped backoff, and an alert is raised after a few attempts.
 * - Built on `lock-credentials`; it never talks to a lock itself, so it is vendor-neutral.
 */

export const GuestAccessStateSchema = z.enum([
  /** Written to the lock on a disabled user; not started yet. */
  'scheduled',
  /** The user is enabled: the PIN opens the lock. */
  'active',
  /** The grant ended but the lock could not be cleaned; retried until it can. */
  'revoke-pending',
  /** The user is gone from the lock. */
  'revoked',
  /** The lock refuses the change for good (see `lastError`); an operator must act. */
  'failed',
])
export type GuestAccessState = z.infer<typeof GuestAccessStateSchema>

/** A grant as persisted. It never holds the PIN. */
export const GuestGrantSchema = z.object({
  grantId: z.string().min(1),
  deviceId: z.number().int().nonnegative(),
  /** The user's slot on the lock. */
  userIndex: z.number().int().positive(),
  name: z.string(),
  /** Ms epoch. */
  startsAt: z.number(),
  endsAt: z.number(),
  state: GuestAccessStateSchema,
  /** Why the last attempt on the lock did not go through; absent = no failure. */
  lastError: z.string().optional(),
  /** How many times the revoke was tried; absent = never. */
  revokeAttempts: z.number().int().nonnegative().optional(),
  /** Ms epoch before which the reconcile pass does not try the revoke again. */
  nextRevokeAt: z.number().optional(),
  /** Whether the alert for a revoke stuck past the attempt bound has been raised. */
  revokeAlerted: z.boolean().optional(),
})
export type GuestGrant = z.infer<typeof GuestGrantSchema>

/** Why a guest PIN was not created or revoked. A refusal is an answer, not a failure of the call. */
export const GuestAccessRefusalSchema = z.union([
  LockCredentialsRefusalSchema,
  z.enum([
    /** The window is empty or already over. */
    'invalid-window',
    /** The lock did not answer. Nothing was left on it. */
    'unreachable',
    /** No such grant. */
    'grant-not-found',
  ]),
])
export type GuestAccessRefusal = z.infer<typeof GuestAccessRefusalSchema>

export const GuestAccessResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), grant: GuestGrantSchema }),
  z.object({
    ok: z.literal(false),
    reason: GuestAccessRefusalSchema,
    code: z.number().int().nullable(),
  }),
])
export type GuestAccessResult = z.infer<typeof GuestAccessResultSchema>

export const lockGuestAccessCapability = {
  name: 'lock-guest-access',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * Write a PIN to a disabled user of the lock, valid between `startsAt` and `endsAt`.
     * The PIN is not kept. A failed write leaves nothing on the lock.
     */
    createGuestAccess: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        name: z.string().trim().min(1).max(10),
        pin: z
          .string()
          .regex(/^\d{4,10}$/)
          .meta({ secret: true }),
        startsAt: z.number(),
        endsAt: z.number(),
      }),
      GuestAccessResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** The grants of one lock, or of every lock. */
    listGuestAccess: method(
      z.object({ deviceId: z.number().int().nonnegative().optional() }),
      z.array(GuestGrantSchema),
      { kind: 'query', auth: 'admin' },
    ),
    /** End a grant now: disable, clear and delete the user. Idempotent. */
    revokeGuestAccess: method(z.object({ grantId: z.string().min(1) }), GuestAccessResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      timeoutMs: 120_000,
    }),
  },
  vocabulary: {
    notOperatorFacing: 'the guest PINs of a lock, managed from its access tab',
  },
} as const satisfies CapabilityDefinition

export type ILockGuestAccessProvider = InferProvider<typeof lockGuestAccessCapability>
