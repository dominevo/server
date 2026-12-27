import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'

/**
 * The users of a lock and the credentials each one holds (planning#1234, D1182).
 *
 * Vendor-neutral: a provider maps its lock's own user table onto this shape.
 *
 * - A walk wakes a battery lock (planning#793), so the table is read when the operator asks
 *   (`refreshUsers`) and by the provider itself on two occasions only (planning#1683): it was
 *   never read, or the lock named a user slot the cached table does not hold. Never on a
 *   timer, and after an automatic read that did not help not again for a day. `getStatus`
 *   answers from the slice (D224) and never touches the lock.
 * - The name a person sees is the one DOMINEVO gives the user (`setUserName`), else the lock's
 *   own. The provider resolves it once, when it records an operation (D1303).
 * - A PIN is a secret. It is written to the lock and goes nowhere else: it is never
 *   returned, logged, stored, placed in a slice or an event. `setCredential` takes it,
 *   `getStatus` only ever names the KIND and the slot of a credential.
 * - A fingerprint or a face is enrolled on the lock itself. Dominevo lists, renames and
 *   deletes the user and clears the credential, it cannot enrol one.
 * - A lock may refuse a change (a user created by another fabric can be read-only). That
 *   is an answer, a typed `ok: false`, not an exception.
 */

export const LockCredentialKindSchema = z.enum(['pin', 'rfid', 'fingerprint', 'fingervein', 'face'])
export type LockCredentialKind = z.infer<typeof LockCredentialKindSchema>

export const LockCredentialSchema = z.object({
  kind: LockCredentialKindSchema,
  /** The credential's slot on the lock. */
  index: z.number().int().nonnegative(),
})
export type LockCredential = z.infer<typeof LockCredentialSchema>

export const LockUserSchema = z.object({
  /** The user's slot on the lock (1-based on a Matter lock). */
  userIndex: z.number().int().positive(),
  /**
   * The name stored on the LOCK; `null` = the slot has none (D393). The name Dominevo gives
   * the user is separate and wins over it: `listUserNames`.
   */
  name: z.string().nullable(),
  /** `false` = occupied but disabled: its credentials do not open the lock. */
  enabled: z.boolean(),
  /** What the user holds. Kinds and slots only, never a value. */
  credentials: z.array(LockCredentialSchema),
  /**
   * `true` = the lock will not let this fabric change the user, `false` = it will,
   * `null` = not known (never `false` by default, D393).
   */
  readOnly: z.boolean().nullable(),
})
export type LockUser = z.infer<typeof LockUserSchema>

export const LockCredentialsStatusSchema = z.object({
  /** The lock supports a user table; `null` = the provider cannot tell yet (D393). */
  supported: z.boolean().nullable(),
  /** The users as last read from the lock; empty until `refreshedAt` is set. */
  users: z.array(LockUserSchema),
  /** The most users the lock holds; `null` = unknown. */
  maxUsers: z.number().int().positive().nullable(),
  /** Ms epoch of the last walk of the lock's table; `null` = never walked. */
  refreshedAt: z.number().nullable(),
})
export type LockCredentialsStatus = z.infer<typeof LockCredentialsStatusSchema>

/** Why a lock did not do what was asked. A refusal is an answer, not a failure of the call. */
export const LockCredentialsRefusalSchema = z.enum([
  /** The lock has no user table. */
  'unsupported',
  /** The lock does not let this fabric change that user. */
  'read-only',
  /** No such user (or credential) on the lock's cached table. */
  'not-found',
  /** The table was never read: refresh first. */
  'refresh-first',
  /** Every user slot is taken. */
  'no-free-slot',
  /** The cached table is out of date: the slot or credential we picked is taken. Refresh first. */
  'stale-table',
  /** The lock answered the command with a failure status. */
  'rejected',
])
export type LockCredentialsRefusal = z.infer<typeof LockCredentialsRefusalSchema>

/** A change that went through, or the reason it did not. `userIndex` names the user it touched. */
export const LockCredentialsChangeResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), userIndex: z.number().int().positive() }),
  z.object({
    ok: z.literal(false),
    reason: LockCredentialsRefusalSchema,
    /** The lock's own status code when it rejected the command. */
    code: z.number().int().nullable(),
  }),
])
export type LockCredentialsChangeResult = z.infer<typeof LockCredentialsChangeResultSchema>

export const LockCredentialsRefreshResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), status: LockCredentialsStatusSchema }),
  z.object({
    ok: z.literal(false),
    reason: LockCredentialsRefusalSchema,
    code: z.number().int().nullable(),
  }),
])
export type LockCredentialsRefreshResult = z.infer<typeof LockCredentialsRefreshResultSchema>

/**
 * The name Dominevo gives a lock user (planning#1683, D1303): free text, or a household account
 * whose display name is read live. It lives in Dominevo and is never written to the lock.
 */
export const LockUserAssignmentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('name'), name: z.string().trim().min(1).max(60) }),
  z.object({ kind: z.literal('account'), accountId: z.string().min(1) }),
])
export type LockUserAssignment = z.infer<typeof LockUserAssignmentSchema>

export const LockUserNamingSchema = z.object({
  /** The user's slot on the lock. */
  userIndex: z.number().int().positive(),
  assignment: LockUserAssignmentSchema,
  /** What it reads as now; `null` = an account that no longer exists, or could not be read. */
  name: z.string().nullable(),
})
export type LockUserNaming = z.infer<typeof LockUserNamingSchema>

export const LockUserNamesSchema = z.object({ names: z.array(LockUserNamingSchema).readonly() })
export type LockUserNames = z.infer<typeof LockUserNamesSchema>

const DeviceIdSchema = z.number().int().nonnegative()
const UserIndexSchema = z.number().int().positive()
const UserNameSchema = z.string().trim().min(1).max(10)

export const lockCredentialsCapability = {
  name: 'lock-credentials',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.Lock],
  methods: {
    /** The users as last read from the lock. Never touches the lock. */
    getStatus: method(z.object({ deviceId: DeviceIdSchema }), LockCredentialsStatusSchema, {
      kind: 'query',
      auth: 'admin',
    }),
    /**
     * Walk the lock's user table and replace the slice with what it holds. The operator's
     * "read now": it wakes a battery lock, so no client calls it on a timer. The provider's own
     * bounded read (see the header) takes the same path.
     */
    refreshUsers: method(
      z.object({ deviceId: DeviceIdSchema }),
      LockCredentialsRefreshResultSchema,
      { kind: 'mutation', auth: 'admin', timeoutMs: 120_000 },
    ),
    /** Add a user in the first free slot. Enabled unless `enabled: false`. Needs a refreshed table. */
    createUser: method(
      z.object({
        deviceId: DeviceIdSchema,
        name: UserNameSchema,
        enabled: z.boolean().default(true),
      }),
      LockCredentialsChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** The names Dominevo gives this lock's users. Never touches the lock. */
    listUserNames: method(z.object({ deviceId: DeviceIdSchema }), LockUserNamesSchema, {
      kind: 'query',
      auth: 'admin',
    }),
    /**
     * Name a user in Dominevo, or take the name away (`null`). Nothing is written to the lock,
     * so it also works on a user the lock will not let us change. `not-found` = no such account.
     */
    setUserName: method(
      z.object({
        deviceId: DeviceIdSchema,
        userIndex: UserIndexSchema,
        assignment: LockUserAssignmentSchema.nullable(),
      }),
      LockCredentialsChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Change the name stored on the LOCK (short; some locks refuse it). See `setUserName`. */
    renameUser: method(
      z.object({
        deviceId: DeviceIdSchema,
        userIndex: UserIndexSchema,
        name: UserNameSchema,
      }),
      LockCredentialsChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Enable or disable a user without touching its credentials. */
    setUserEnabled: method(
      z.object({
        deviceId: DeviceIdSchema,
        userIndex: UserIndexSchema,
        enabled: z.boolean(),
      }),
      LockCredentialsChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Remove the user and every credential it holds. */
    deleteUser: method(
      z.object({ deviceId: DeviceIdSchema, userIndex: UserIndexSchema }),
      LockCredentialsChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Set the user's PIN (adds it, or replaces the one it holds). The PIN is written to
     * the lock and nowhere else. Fingerprints and faces are enrolled on the lock.
     */
    setCredential: method(
      z.object({
        deviceId: DeviceIdSchema,
        userIndex: UserIndexSchema,
        kind: z.literal('pin'),
        pin: z
          .string()
          .regex(/^\d{4,10}$/)
          .meta({ secret: true }),
      }),
      LockCredentialsChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Clear one credential of the user, or every one of that kind when `index` is omitted.
     * Works for any kind, including a fingerprint or a face enrolled on the lock.
     */
    clearCredential: method(
      z.object({
        deviceId: DeviceIdSchema,
        userIndex: UserIndexSchema,
        kind: LockCredentialKindSchema,
        index: z.number().int().nonnegative().optional(),
      }),
      LockCredentialsChangeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  status: {
    schema: LockCredentialsStatusSchema,
    kind: 'command-driven',
  },
  runtimeState: LockCredentialsStatusSchema,
  /**
   * Runtime-state durability: **restored**. The table is expensive to read (a battery
   * lock), so a restart keeps what the operator last saw rather than an empty list.
   * Enforced by `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'restored',
  /** A user table is management data, not a series worth keeping. */
  history: 'none',
  vocabulary: {
    noun: 'Lock users',
    order: 1065,
  },
} as const satisfies CapabilityDefinition

export type ILockCredentialsProvider = InferProvider<typeof lockCredentialsCapability>
