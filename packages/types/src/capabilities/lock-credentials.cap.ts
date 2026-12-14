import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'

/**
 * The users of a lock and the credentials each one holds (planning#1234, D1182).
 *
 * Vendor-neutral: a provider maps its lock's own user table onto this shape.
 *
 * - The table is read ONLY when the operator asks (`refreshUsers`): a lock is a battery
 *   device and a walk wakes it (planning#793). `getStatus` answers from the slice (D224)
 *   and never touches the lock.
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
  /** The name stored on the lock; `null` = the slot has none (D393). */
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
     * Walk the lock's user table and replace the slice with what it holds. Only when the
     * operator asks: a battery lock is woken by every read, so nothing calls this on a timer.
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
