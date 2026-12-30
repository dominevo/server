/**
 * `device-removal-hook` — the reliable way an addon learns a device was DELETED,
 * so it can delete what it keeps for that device (D865).
 *
 * ## Why an event was not enough
 *
 * `DeviceUnregistered` is telemetry and may be dropped (D8, D11). An addon that
 * hung its per-device clean-up on it left durable garbage whenever the event was
 * lost, the addon was down, or it was restarting at that moment — footage,
 * analytics rows and settings of device 4483 outlived the device. Loss of this
 * signal corrupts durable state, so it travels by RPC with a recorded fact
 * behind it (D8: "if loss would corrupt durable state, use RPC plus a reconcile").
 *
 * ## The three pieces
 *
 * 1. device-manager records a TOMBSTONE per deleted device
 *    (`deviceManager.listDeletedSince`). The tombstone is written by the delete
 *    path only — a device that is unregistered, offline or whose provider is
 *    restarting is NOT deleted and gets none.
 * 2. After a delete, device-manager calls `onDeviceRemoved` on EVERY provider of
 *    this collection, concurrently (one failing never delays the others), each with bounded retries, logged.
 * 3. An implementer that was down asks `deviceManager.listDeletedSince` at start
 *    (and periodically) and runs its own `onDeviceRemoved` for each tombstone it
 *    may have missed. Reconcile is driven by tombstones, never by "the device is
 *    not in the current list": a failed or partial list read must not destroy data.
 *
 * ## Contract for an implementer
 *
 * - **Idempotent.** It is called again by a retry, by a reconcile and by the
 *   admin cleanup of data that predates tombstones. A device with nothing left
 *   answers zero counts.
 * - **One key per store** in `counts`, deleted rows/files per store, so the log
 *   line and the admin dry run can say where the data was.
 * - **Training datasets are NOT device data** and are never deleted by a hook.
 * - **Per-device SETTINGS are not hooked.** Configuration lives in the standard
 *   per-device store (`ctx.settings.*DeviceStore`), which device-manager clears
 *   for every addon centrally at delete time. This hook is for device DATA
 *   that is not settings: footage, event media, analytics rows, history.
 * - A provider that cannot tell is allowed to throw; the caller retries it.
 *
 * `listDeviceData` is the read side of the admin "Clean data of deleted devices"
 * action: which device ids this addon holds data for, and how much per store. It
 * never deletes. device-manager decides which of those ids are absent from the
 * fleet, from TWO consistent reads of the device list (D49).
 */

import { z } from 'zod'
import { NonNegativeInt, PositiveInt } from '../schema-parts.js'
import { DeviceType } from '../device/device-type.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import {
  type CapabilityDefinition,
  type InferProvider,
  method,
  optionalMethod,
} from './capability-definition.js'

/** What a hook is told about the deletion. */
export const DeviceRemovedInputSchema = z.object({
  deviceId: PositiveInt,
  /** Epoch ms the device was deleted (the tombstone's `deletedAt`). */
  deletedAt: z.number(),
  /** The addon that owned the device, as device-manager last knew it. */
  providerAddonId: z.string(),
})

export type DeviceRemovedInput = z.infer<typeof DeviceRemovedInputSchema>

/** Rows/files/refs deleted, per store this implementer owns. */
export const DeviceRemovedResultSchema = z.object({
  counts: z.record(z.string(), NonNegativeInt),
})

export type DeviceRemovedResult = z.infer<typeof DeviceRemovedResultSchema>

/** One (store, device) pair an implementer holds data for. */
export const DeviceDataEntrySchema = z.object({
  store: z.string(),
  deviceId: PositiveInt,
  /** Rows (or files) held for the device in the store. */
  count: NonNegativeInt,
})

export type DeviceDataEntry = z.infer<typeof DeviceDataEntrySchema>

/** What kind of thing refers to a device. */
export const DEVICE_REFERENCE_KINDS = [
  'automation',
  'scheduler',
  'action',
  'composition',
  'template-instance',
  'notification-rule',
  'notification-mute',
  'device-link',
  'export',
  'dashboard',
  'daylight-setting',
  /** A person who was given this device by name. */
  'access',
] as const

/**
 * What the provider's own `onDeviceRemoved` does to the reference:
 * `blocks-delete` stops the delete, `rewritten` keeps the thing without the
 * device, `deleted-with-device` deletes it, `dropped` only forgets the reference
 * and leaves the thing as it was, and `kept` leaves the thing as it was WITH the
 * reference: a trigger, a condition or a hand-edited block that still names the
 * device and is shown as missing until the operator removes or replaces it.
 */
export const DEVICE_REFERENCE_EFFECTS = [
  'blocks-delete',
  'rewritten',
  'deleted-with-device',
  'dropped',
  'kept',
] as const

export const DeviceReferenceSchema = z.object({
  kind: z.enum(DEVICE_REFERENCE_KINDS),
  /** The addon that holds the reference. */
  owner: z.string(),
  refId: z.string(),
  label: z.string(),
  effect: z.enum(DEVICE_REFERENCE_EFFECTS),
})

export type DeviceReference = z.infer<typeof DeviceReferenceSchema>

export const DeviceUseInputSchema = z.object({ deviceId: PositiveInt })

/** `read: 'failed'` is never an empty list: the references are unknown. */
export const DeviceUseResultSchema = z.object({
  read: z.enum(['ok', 'failed']),
  error: z.string().nullable(),
  references: z.array(DeviceReferenceSchema),
})

export type DeviceUseResult = z.infer<typeof DeviceUseResultSchema>

/** What a re-point did, or would do, to one reference. */
export const DEVICE_REPOINT_OUTCOMES = [
  'would-repoint',
  'repointed',
  'merged',
  'cannot-repoint',
] as const

export const DeviceRepointInputSchema = z.object({
  fromDeviceId: PositiveInt,
  toDeviceId: PositiveInt,
  /** Reads only: say what would happen, change nothing. */
  dryRun: z.boolean(),
  /**
   * A container fold only: the type `toDeviceId` becomes once `fromDeviceId` is folded into it.
   * An owner judges what it rewrites against that shape (the target carries the child's native
   * caps too), not against the container it is now. Absent: the target as it is.
   */
  targetBecomes: z.enum(DeviceType).optional(),
  /**
   * Move ONLY these references (planning#1462: a folded device going back returns what the fold
   * took, nothing else). `recordedFor` is the device id they were recorded under: a `refId` built
   * from the device carries that id. Match with `repointSelector`, and answer `selected: true`.
   */
  only: z
    .object({
      refs: z
        .array(z.object({ owner: z.string(), kind: z.string(), refId: z.string() }))
        .readonly(),
      recordedFor: PositiveInt,
      /**
       * The integration of the device: every per-device setting it keeps on the source goes too,
       * because it was made for the form the device leaves.
       */
      settingsOf: z.string().optional(),
    })
    .optional(),
  /**
   * A dry run only (planning#1462): these references leave `toDeviceId` before the move happens (a
   * device going from one form to another first gives back what the first fold took). Judge the
   * target without them (`leavesTarget`).
   */
  targetWithout: z
    .object({
      refs: z
        .array(z.object({ owner: z.string(), kind: z.string(), refId: z.string() }))
        .readonly(),
    })
    .optional(),
  /**
   * A dry run only: `toDeviceId` does not exist yet and will be created with this identity. An
   * owner that looks the target up uses this instead of failing on a device it cannot find.
   */
  targetIdentity: z.object({ addonId: z.string(), stableId: z.string() }).optional(),
})

export type DeviceRepointInput = z.infer<typeof DeviceRepointInputSchema>

/** A reference as `describeDeviceUse` names it, plus what the re-point did to it. */
export const DeviceRepointedReferenceSchema = DeviceReferenceSchema.omit({ effect: true }).extend({
  outcome: z.enum(DEVICE_REPOINT_OUTCOMES),
  /** Why, in words an operator can read — always set for `cannot-repoint`. */
  detail: z.string(),
  /** An export the outside world still recognises after the move. Absent: it sees a new device. */
  keepsIdentity: z.boolean().optional(),
})

export type DeviceRepointedReference = z.infer<typeof DeviceRepointedReferenceSchema>

/** `read: 'failed'` is never an empty list: the references are unknown. */
export const DeviceRepointResultSchema = z.object({
  read: z.enum(['ok', 'failed']),
  error: z.string().nullable(),
  references: z.array(DeviceRepointedReferenceSchema),
  /**
   * `true` when the owner honoured `only`. Absent from an answer to a call that carried it: an
   * older owner that would move everything, so the caller must not let it write.
   */
  selected: z.boolean().optional(),
})

export type DeviceRepointResult = z.infer<typeof DeviceRepointResultSchema>

export const deviceRemovalHookCapability = {
  name: 'device-removal-hook',
  scope: 'system',
  mode: 'collection',
  internal: true,
  methods: {
    /** Delete everything this addon keeps for the deleted device. Idempotent. */
    onDeviceRemoved: method(DeviceRemovedInputSchema, DeviceRemovedResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Which devices this addon holds data for, per store. Reads only. */
    listDeviceData: method(z.void(), z.array(DeviceDataEntrySchema).readonly(), {
      auth: 'admin',
    }),
    /**
     * What this addon holds that refers to the device, and what its
     * `onDeviceRemoved` would do to each. Reads only; optional — an addon that
     * does not answer is reported `not-implemented` by the caller.
     */
    describeDeviceUse: optionalMethod(DeviceUseInputSchema, DeviceUseResultSchema, {
      auth: 'admin',
    }),
    /**
     * Move what this addon holds that refers to `fromDeviceId` onto
     * `toDeviceId`, through its OWN api — never by another addon writing into
     * its stores. Idempotent: a second run finds nothing left to move. A
     * reference that cannot be moved safely (hand-edited code, an identity the
     * outside world keys on) is `cannot-repoint`, never silently dropped.
     * `dryRun` only reports. `only` limits the move to the listed references.
     * Optional — an addon that does not answer is reported `not-implemented` by the caller.
     */
    repointDeviceReferences: optionalMethod(DeviceRepointInputSchema, DeviceRepointResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  /** In-process only — enumerated through `addons.listCapabilityProviders`. */
  mount: { kind: 'skip' },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition

export type IDeviceRemovalHookProvider = InferProvider<typeof deviceRemovalHookCapability>
