/**
 * The device as `deviceManager.listAll`, `getDevice` and `getChildren` answer it. A module of its
 * own, with no capability, so a client bundle parses the list without carrying the capability.
 */
import { z } from 'zod'
import { DeviceAliasSchema } from '../../device/device-alias.js'
import { DeviceIdentifiersSchema } from '../../device/device-identifiers.js'
import { DeviceType } from '../../device/device-type.js'
import { SourceInfoSchema } from '../../device/source-info.js'
import { TileChoiceSchema } from '../../device/tile/tile-choice.js'
import { TagsFieldSchema } from '../../tags/tag.js'

/** One child-placement directive on a container's `childLayout`. Structurally
 *  identical to `ChildLayoutEntry` in `device-management.ts` — the cap wire
 *  shape for the same field. The child is identified by its re-sync-stable
 *  accessory `stableIdSuffix` (`childKey`); listed children are grouped into
 *  named accordion sections (with optional intra-section order). */
export const ChildLayoutEntrySchema = z.object({
  childKey: z.string(),
  section: z.string(),
  order: z.number().optional(),
  // Section-level default-collapsed hint: when true the accordion section this
  // entry belongs to renders closed by default. The section is treated as
  // collapsed if ANY of its entries sets collapsed:true; consistent values
  // across a section's entries are recommended but not enforced. Absent ⇒ open.
  collapsed: z.boolean().optional(),
})

/** Cap-wire shape of a per-cap display refinement — mirrors
 *  `DeviceCapDisplayOverride` in `device-management.ts`. */
export const DeviceCapDisplayOverrideSchema = z.object({
  unit: z.string().min(1).optional(),
  precision: z.number().int().min(0).max(10).optional(),
})

/** Cap-wire shape of an operator-authored per-device display override —
 *  mirrors `DeviceDisplayOverride` in `device-management.ts`. `precision`
 *  bounds mirror `numeric-sensor.cap.ts` (`int 0-10`). */
export const DeviceDisplayOverrideSchema = z.object({
  icon: z.string().min(1).optional(),
  label: z.string().min(1).optional(),
  unit: z.string().min(1).optional(),
  precision: z.number().int().min(0).max(10).optional(),
  hidden: z.boolean().optional(),
  perCap: z.record(z.string(), DeviceCapDisplayOverrideSchema).optional(),
})

/** What a folded child was called and where it stood (planning#1462). */
export const AbsorbedChildSchema = z.object({
  name: z.string(),
  location: z.string().nullable(),
  areaId: z.string().nullable(),
})

/**
 * Serializable projection of a live IDevice.
 * Returned by listAll, getDevice, getChildren.
 * Live methods (getStreamSources, getConfigSchema) are separate calls.
 */
export const DeviceInfoSchema = z.object({
  /** Progressive, system-wide unique number. Allocated synchronously by
   *  `device-manager.allocateDeviceId` BEFORE the owning `IDevice` is
   *  constructed, so every live device exposes an `id` — no transient
   *  null window. Distinct from `stableId`, which is unique per
   *  integration. Ids are monotonic and never reissued on removal. */
  id: z.number(),
  stableId: z.string(),
  addonId: z.string(),
  type: z.enum(DeviceType),
  name: z.string(),
  /** The name a value template uses for this device (`{{ stufa_veranda.temperature }}`),
   *  entity_id style. Generated once from the name at first registration, unique
   *  cluster-wide, editable through `setAlias`, NOT changed by a rename (D1021).
   *  Optional: a record produced by an older build omits it until the boot
   *  backfill has run. */
  alias: DeviceAliasSchema.optional(),
  /** Operator-organisational location label. `null` when unset. */
  location: z.string().nullable(),
  /** The room id (D1089); `location` is its current name, DERIVED and read-only. */
  locationId: z.string().nullable().optional(),
  /** The area (planning#961): the id of an `areas` record, `null` when unassigned. Callers
   *  resolve the name and path through `listAreas`. */
  areaId: z.string().nullable().optional(),
  /** Operator tags (D1054), kept on the device meta beside `location`. Absent = no tags. */
  tags: TagsFieldSchema.optional(),
  /** The tag ids (D1089); `tags` is their current names, DERIVED and read-only. */
  tagIds: z.array(z.string()).optional(),
  /** Soft-disabled flag. */
  disabled: z.boolean(),
  parentDeviceId: z.number().nullable(),
  /**
   * The device this row is LISTED under (planning#1361): its parent, when the shared nesting
   * rule (`isNestedUnderParent`) says the row nests, else `null` = a top-level row. Computed by
   * `listAll` over the whole fleet, so every list (the admin Devices table, the Watch) groups
   * the same way and no client decides. Absent = not computed by this call (`getDevice`,
   * `getChildren`): never read as "top-level" (D315).
   */
  groupParentId: z.number().nullable().optional(),
  /** Optional semantic role — `DeviceRole` string. null for top-level devices. */
  role: z.string().nullable().optional(),
  online: z.boolean(),
  /** Ms epoch of the last time the device itself was heard from, read from its
   *  `device-status` slice (planning#1040). Absent = unknown, never 0 (D393). */
  lastSeenAt: z.number().optional(),
  /** True when the device's initial feature-probe has completed (or it has
   *  no probe) — exported shape is stable; exporters gate advertise on this.
   *  Optional for deploy-order resilience: a record produced by an older
   *  device-manager build omits it, and consumers treat absent as "not ready"
   *  (export gate carries forward, never advertises a partial shape). */
  probed: z.boolean().optional(),
  /** Whether the device has at least one FUNCTION capability (a native cap
   *  outside `DIAGNOSTIC_CAPS`), from the caps registered for it so far.
   *  Absent = unknown (no native cap registered yet), never `false` (D315);
   *  `isPickable` then falls back to the type rule. */
  hasFunctionCap: z.boolean().optional(),
  features: z.array(z.string()),
  /** true when the device has a getStreamSources() method (ICameraDevice) */
  isCamera: z.boolean(),
  /** Current config values — serializable snapshot */
  config: z.record(z.string(), z.unknown()),
  /** Paths inside `config` the device's schema declares secret (D783) —
   *  what the non-admin redaction withholds. Paths, never values. Absent
   *  when the owning runner has not reported them. */
  secretConfigPaths: z.array(z.string()).optional(),
  /** Hardware + identity blob (manufacturer / model / firmware / sn /
   *  uid / mac / …). Populated by drivers; editable via setMetadata. */
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  /** Provider-declared identifiers (D1059): typed, normalised, written only by
   *  the owning provider via `setIdentifiers`; read-only for the operator.
   *  Absent ⇒ the provider declared none. */
  identifiers: DeviceIdentifiersSchema.optional(),
  /** The identity of the device at the far end of this device's physical
   *  link (D1059 amended by D1063) — a PoE port's wired client. Written only by
   *  the owning provider via `setAttachedIdentifiers`; it never makes the two
   *  devices the same device. Absent ⇒ none declared. */
  attachedIdentifiers: DeviceIdentifiersSchema.optional(),
  /** Optional upstream-system identity + rendering envelope. See
   *  `SourceInfo` in `packages/types/src/device/source-info.ts`. */
  sourceInfo: SourceInfoSchema.optional(),
  /** Owning integration id, stamped at create — used by the core to
   *  cascade-delete an integration's devices. Optional: only present
   *  when the device was created through an integration (e.g. HA). */
  integrationId: z.string().optional(),
  linkDeviceId: z.number().nullable().optional(),
  /** The user who owns the device (planning#946). Absent = unowned. */
  ownerUserId: z.string().optional(),
  /**
   * When (ms) the device last passed from one owner to another: a non-administrator reads its
   * position history from here on (D1250). Absent = it never changed owner.
   */
  ownerSince: z.number().optional(),
  /** Durable primary-child override for a CONTAINER device, keyed on the
   *  chosen child's re-sync/rename-stable `entityId`. Survives a re-sync
   *  that reallocates the child's numeric id. `null` clears the override. */
  primaryChildEntityId: z.string().nullable().optional(),
  /** Container-level layout hint: assigns specific child/accessory devices to
   *  named accordion sections (with optional intra-section order). See
   *  `DeviceMeta.childLayout`. Absent ⇒ no layout declared. */
  childLayout: z.array(ChildLayoutEntrySchema).readonly().optional(),
  /** The children a container stands for, most preferred first, by accessory
   *  `childKey`. Provider-declared. See `DeviceMeta.primaryChildPreference`. */
  primaryChildPreference: z.array(z.string()).readonly().optional(),
  /** Operator-authored per-device display override. See `DeviceMeta.display`. */
  display: DeviceDisplayOverrideSchema.optional(),
  /** What the operator chose for the device's tile (planning#1420). Absent = automatic. */
  tileChoice: TileChoiceSchema.optional(),
  /**
   * The child a folded device took the place of. A device whose own name and role do not say what it
   * moves is judged by this name and room as well. Absent = not folded, or folded before it was kept.
   */
  absorbed: AbsorbedChildSchema.optional(),
})

/** What `deviceManager.listAll` answers. */
export const DeviceInfoListSchema = z.array(DeviceInfoSchema)
