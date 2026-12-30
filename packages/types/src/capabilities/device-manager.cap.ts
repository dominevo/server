/**
 * Device Manager capability — hub-side singleton that unifies device persistence,
 * live registry access, and all management operations into a single tRPC surface.
 *
 * Replaces:
 *   - `device-persistence` capability (persistence methods absorbed here)
 *   - `device-management.router.ts` (deleted in Phase 2)
 *   - `device-ops.router.ts` (compat layer — deleted; device-provider ops absorbed here)
 *
 * All device provider addons (rtsp, onvif, …) are hub-local: they may
 * fork into separate processes but never run on remote cluster agents. Therefore:
 *   - No nodeId routing needed — this is a pure hub singleton.
 *   - The hub's DeviceRegistry is the single source of truth for all live devices.
 *   - No shadow registry or cross-node aggregation required.
 *
 * Forked workers register devices back to the hub via `ctx.devices`
 * (DeviceManagerApi → ctx.api.deviceManager.registerDevice), same as today.
 */
import { z } from 'zod'
import { DEVICE_CHILDREN_BATCH_MAX } from '../device/children-batch-max.js'
import { DeviceAliasSchema } from '../device/device-alias.js'
import {
  DeviceFormReasonSchema,
  DeviceFormStaySchema,
  DeviceFormThingSchema,
  DeviceFormsDeclarationSchema,
  DeviceFormsSchema,
  GetDeviceFormsInputSchema,
  SetDeviceFormInputSchema,
} from '../device/device-forms.js'
import { DeviceIdentifierKeySchema, DeviceIdentifiersSchema } from '../device/device-identifiers.js'
import { IdentityCandidatesSchema } from '../device/device-identity-candidates.js'
import { DeviceType } from '../device/device-type.js'
import { TileChoiceSchema } from '../device/tile/tile-choice.js'

import { IconKeySchema } from '../device/icon-catalog.js'
import { IdentityLinkDecisionSchema, IdentityLinksReadSchema } from '../device/identity-links.js'
import {
  LOCATION_DESCRIPTION_MAX,
  LocationDescriptionAssignmentSchema,
  LocationIconAssignmentSchema,
} from '../device/location-icon.js'
import { SiteZoneSchema } from '../device/site-zone.js'
import { SourceInfoSchema } from '../device/source-info.js'
import type { ExtensionSlotDescriptor } from '../device-extension/slot-descriptor.js'
import {
  AreaPatchSchema,
  AreaSchema,
  RoomNameSchema,
  RoomPatchSchema,
  RoomSchema,
} from '../entities/entities.js'
import {
  DeviceTemplateRefusalSchema,
  DeviceTemplateRenderSchema,
  DeviceTemplateSchema,
  DeviceTemplateThisDeviceSchema,
} from '../expression/device-template.js'
import { DeviceReportInputSchema, DeviceReportResultSchema } from '../interfaces/device-report.js'
import { AdoptionJobSchema } from '../interfaces/adoption-job.js'
import { CameraSwitchIdSchema } from '../interfaces/camera-switches.js'
import { TagColorIdSchema, TagsFieldSchema } from '../tags/tag.js'
import { ReadingQuantitySchema } from '../units/quantity.js'
import { SettingsSchemaWithValuesSchema } from './addon-settings.cap.js'
import { type CapabilityDefinition, method } from './capability-definition.js'
import {
  AdoptInputSchema as AdoptionAdoptInputSchema,
  AdoptResultSchema as AdoptionAdoptResultSchema,
  AdoptionFilterSchema,
  ListCandidatesInputSchema as AdoptionListCandidatesInputSchema,
  ListCandidatesOutputSchema as AdoptionListCandidatesOutputSchema,
  AdoptionRecordSchema,
  ReleaseInputSchema as AdoptionReleaseInputSchema,
  ResyncInputSchema as AdoptionResyncInputSchema,
  ResyncResultSchema as AdoptionResyncResultSchema,
  AdoptionStatusSchema,
  AdoptModeSchema,
} from './device-adoption.cap.js'
import {
  DeviceSummarySchema,
  DiscoveryCandidateSchema,
  FieldProbeResultSchema,
} from './device-provider.cap.js'
import { DeviceReferenceSchema, DeviceRepointedReferenceSchema } from './device-removal-hook.cap.js'
import { DeviceSearchInputSchema, DeviceSearchResultSchema } from './device-search.js'
import {
  DiscoveryObservationSchema,
  OfferedCandidateSchema,
  OfferedProposalSchema,
} from './schemas/discovery-proposals.js'
import { StreamSourceEntrySchema } from './schemas/streaming-shared.js'
import { AddFoundTvResultSchema, TvSearchSchema } from './schemas/tv-search.js'

/**
 * Re-exported so the root barrel's device-manager surface is unchanged. The
 * number itself lives in a schema-free module because the addon-runner needs it
 * too and may not reach this file — see `device/children-batch-max.ts`.
 */
export { DEVICE_CHILDREN_BATCH_MAX }

// ── Output schemas ────────────────────────────────────────────────────────────

/** One child-placement directive on a container's `childLayout`. Structurally
 *  identical to `ChildLayoutEntry` in `device-management.ts` — the cap wire
 *  shape for the same field. The child is identified by its re-sync-stable
 *  accessory `stableIdSuffix` (`childKey`); listed children are grouped into
 *  named accordion sections (with optional intra-section order). */
const ChildLayoutEntrySchema = z.object({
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

/** Cap-wire shape of a per-role display default — mirrors `RoleDisplayDefault`
 *  in `device-management.ts`. Keyed by `DeviceRole` string (role strings cross
 *  the wire as plain strings everywhere else — cf. `DeviceInfoSchema.role`). */
export const RoleDisplayDefaultSchema = z.object({
  unit: z.string().min(1).optional(),
  precision: z.number().int().min(0).max(10).optional(),
  icon: z.string().min(1).optional(),
})

/**
 * Serializable projection of a live IDevice.
 * Returned by listAll, getDevice, getChildren.
 * Live methods (getStreamSources, getConfigSchema) are separate calls.
 */
/** What a provider declares for a container that can become the device it wraps (planning#1204). */
export const ContainerFoldDeclarationSchema = z.object({
  type: z.enum(DeviceType),
  primaryChildKey: z.string().min(1),
})

/** What a folded child was called and where it stood (planning#1462). */
export const AbsorbedChildSchema = z.object({
  name: z.string(),
  location: z.string().nullable(),
  areaId: z.string().nullable(),
})

/** The declaration as kept on the device: `appliedAt` is stamped by the apply only. */
export const ContainerFoldRepointedSchema = z.object({
  childDeviceId: z.number().int().positive(),
  childStableId: z.string(),
  references: z
    .array(
      z.object({
        owner: z.string(),
        refId: z.string(),
        kind: z.string(),
        label: z.string(),
        outcome: z.string(),
        /** The parent was already named by the same thing before the fold: it stays when the device goes back. */
        shared: z.boolean().optional(),
      }),
    )
    .readonly(),
  settingsLost: z.array(z.string()).readonly(),
  /** The fold is older than its record: what is missing from `references` is unknown, not "never moved". */
  partial: z.boolean().optional(),
  child: AbsorbedChildSchema.optional(),
  /** The role the container had of its own before the fold. */
  ownRole: z.string().nullable().optional(),
})

export const ContainerFoldRecordSchema = ContainerFoldDeclarationSchema.extend({
  appliedAt: z.number().optional(),
  /** What the apply moved off the folded child, so it can be moved back (planning#1462). */
  repointed: ContainerFoldRepointedSchema.optional(),
})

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

export const ConfigEntrySchema = z.object({
  key: z.string(),
  value: z.unknown(),
  description: z.string().optional(),
})

// ── Linked devices (camera ↔ companion-device association) ───────────────────
//
// A FIRST-CLASS device-manager concept: which non-camera devices "belong to" a
// camera (sensors in the same room, tree children, operator-picked extras).
// Consumed by pipeline-analytics (per-camera sensor event kinds + history) and
// by the camera detail's devices panel (controls for linked devices).
//
// Resolution: device-tree CHILDREN are ALWAYS included, plus the operator's
// persisted pick list (`_linkedDeviceIds`). There is no `auto` mode any more:
// since D356 nothing links itself — devices in the camera's location are only
// SUGGESTED by the picker, and `LinkedDevicesModeSchema` is `manual`-only. A
// container is never a resolved link; it expands to its children. The camera
// itself is excluded; the result is deduped.
//
// CONFIGURATION is the `linked-devices` extension slot declared below, served
// through `device-extension.setSlot` (D648, D655). The per-camera list
// persists as the reserved key `_linkedDeviceIds` in the device config blob,
// the tracked-event opt-in as `_linkedDeviceTrackedIds`, both written by
// `applyLinkedDevicesPatch`; the contract stores nothing of its own. The
// hand-written "Linked devices" settings section that used to write the same
// keys was retired by D655. Only the RESOLVER query lives on this cap.

/**
 * Only `manual` since D356: the operator picks, nothing links itself. The
 * field survives on the wire because a viewer already OTA'd parses it —
 * drop it once no shipped client reads `mode`.
 */
export const LinkedDevicesModeSchema = z.enum(['manual'])
export type LinkedDevicesMode = z.infer<typeof LinkedDevicesModeSchema>

/** One resolved linked device — the compact projection consumers need. */
export const LinkedDeviceSchema = z.object({
  deviceId: z.number(),
  name: z.string(),
  location: z.string().nullable(),
  features: z.array(z.string()),
  /* whether a state change on this linked device materializes a synthetic tracked event on the
   * camera. Optional for version-skew symmetry — consumers default absent → true. */
  producesTrackedEvents: z.boolean().optional(),
  /* The operator's explicit "Show in notification" choice for this linked device
   * (planning#1282): `show` or `hide`, absent when the device follows its default. */
  notificationOverride: z.enum(['show', 'hide']).optional(),
})
export type LinkedDevice = z.infer<typeof LinkedDeviceSchema>

/**
 * The `linked-devices` extension slot's editable value (D648): the operator's
 * pick list, exactly what `_linkedDeviceIds` persists. Tree children are NOT
 * in it — they are always linked and are not a pick.
 *
 * `trackedDeviceIds` (D655) is the tracked-event opt-in, exactly what
 * `_linkedDeviceTrackedIds` persists: which linked devices materialize a
 * synthetic tracked event on the camera. A read always carries it AS STORED
 * (an absent key reads as `[]`, which is what the resolver makes of it —
 * NONE). On a write it is optional: absent leaves the opt-in untouched, so a
 * card built before D655 cannot erase it by saving the pick list. A present
 * list REPLACES the opt-in; each id must be a pick, a device the camera links
 * by structure (the row's `impliedSources`: tree children, a picked
 * container's child) or already stored — so what was read can always be
 * written back unchanged, and a NEW opt-in outside the linked set is refused.
 */
export const LinkedDevicesSlotValueSchema = z.object({
  deviceIds: z.array(z.number().int().positive()),
  trackedDeviceIds: z.array(z.number().int().positive()).optional(),
  /**
   * "Show in notification" (planning#1282): explicit operator choices only. A linked
   * device in `notificationShownIds` is offered in a notification's controls even
   * when its default is off; one in `notificationHiddenIds` is not, even when its
   * default is on. Every other device follows the default, so a device linked later
   * needs no write. Same contract as `trackedDeviceIds`: a read carries them as
   * stored (absent reads `[]`), a write without them leaves them untouched, a NEW
   * id outside the linked set is refused, and an id in both lists is refused.
   */
  notificationShownIds: z.array(z.number().int().positive()).optional(),
  notificationHiddenIds: z.array(z.number().int().positive()).optional(),
})
export type LinkedDevicesSlotValue = z.infer<typeof LinkedDevicesSlotValueSchema>

/**
 * The `linked-devices` slot — a camera's companion devices, owned by the
 * device manager over `_linkedDeviceIds` (D648, D356). Any device may be a
 * source except a container (its children are picked in its place) and the
 * camera itself.
 */
export const LINKED_DEVICES_SLOT = {
  id: 'linked-devices',
  label: 'Linked devices',
  description:
    'Companion devices of this camera: their controls appear with it, and the ones you ' +
    'opt in produce tracked events on it.',
  shape: 'association',
  hostDeviceTypes: [DeviceType.Camera],
  sourceCaps: 'any',
  cardinality: 'many',
  value: LinkedDevicesSlotValueSchema,
} as const satisfies ExtensionSlotDescriptor

/** One camera's resolved linked set, tagged with the camera it belongs to.
 *  The batch answer needs the tag; the single-device answer already has it
 *  from the input, which is why `getLinkedDevices` keeps the untagged shape. */
export const LinkedDevicesForDeviceSchema = z.object({
  deviceId: z.number(),
  mode: LinkedDevicesModeSchema,
  devices: z.array(LinkedDeviceSchema),
})
export type LinkedDevicesForDevice = z.infer<typeof LinkedDevicesForDeviceSchema>

/** One device's binding map — the shape `getBindings`, `getBindingsBatch` and
 *  `getAllBindings` all answer in. Declared once: three copies of the same
 *  object literal is exactly how the three drift apart. */
export const DeviceBindingsForDeviceSchema = z.object({
  deviceId: z.number(),
  entries: z.array(
    z.object({
      capName: z.string(),
      providerAddonId: z.string(),
      providerNodeId: z.string(),
      nativeAddonId: z.string(),
      /** True for a collection-cap source: wrapped even when it is the native addon. */
      collectionSource: z.boolean().optional(),
      /** The cap's methods the native provider implements; absent = all. */
      implementedMethods: z.array(z.string()).optional(),
    }),
  ),
})
export type DeviceBindingsForDevice = z.infer<typeof DeviceBindingsForDeviceSchema>

/**
 * The STORED wrapper activation for one `(device, capability)` pair — the row
 * `setWrapperActive` writes, read back three-way (D675):
 *
 * - `value` — the store answered and holds an activation: the bound wrapper's
 *   addon id, or `null`, the operator's explicit "off" marker (D62);
 * - `missing` — the store answered, its activation map exists, and it holds
 *   nothing for this pair: the operator never activated or deactivated a
 *   wrapper here;
 * - `failed` — the store could not be read, holds no activation map at all
 *   (an empty or unready snapshot, D44), or holds something that is not an
 *   activation. It carries NO information: a consumer must never read it as
 *   `missing` (D315, D393).
 *
 * This is the persisted INPUT, not the derived `getBindings` view — no registry
 * resolution, no `defaultActive` auto-binding, no cluster native-cap folding.
 */
export const WrapperActivationReadSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('value'), wrapperAddonId: z.string().nullable() }),
  z.object({ kind: z.literal('missing') }),
  z.object({ kind: z.literal('failed'), error: z.string() }),
])
export type WrapperActivationRead = z.infer<typeof WrapperActivationReadSchema>

export { StreamSourceEntrySchema }

export const SavedDeviceRowSchema = z.object({
  /** Numeric id reserved at allocateDeviceId time. */
  id: z.number(),
  /** External-system identifier — required for the worker's `kernel.devices.create()` call. */
  stableId: z.string(),
  type: z.string(),
  name: z.string(),
  /** Operator-organisational location label. `null` when unset. */
  location: z.string().nullable(),
  /** The room id (D1089); `location` is its current name, DERIVED and read-only. */
  locationId: z.string().nullable().optional(),
  /** Operator tags (D1054), kept on the device meta beside `location`. Absent = no tags. */
  tags: TagsFieldSchema.optional(),
  /** The tag ids (D1089); `tags` is their current names, DERIVED and read-only. */
  tagIds: z.array(z.string()).optional(),
  /** Soft-disabled flag. */
  disabled: z.boolean(),
  parentDeviceId: z.number().nullable(),
  /** Optional semantic role — stringified `DeviceRole` enum value. null for top-level devices. */
  role: z.string().nullable().optional(),
})

/** Operator-organisational meta surface — populated by the kernel
 *  on `DeviceContext.deviceMeta` so `BaseDevice` can resolve
 *  `name` / `location` / `disabled` without subclass schema duplication.
 *  Mirrors `DeviceMeta` in `device-management.ts` for the cap wire shape. */
export const DeviceMetaSchema = z.object({
  id: z.number(),
  stableId: z.string(),
  addonId: z.string(),
  type: z.string(),
  name: z.string(),
  /** True once an operator explicitly renamed the device via `setName`. Drives
   *  reconcile name-precedence (preserve operator name vs adopt fresh provider
   *  name). Absent ⇒ treated as user-named (PRESERVE) for legacy rows. See
   *  `DeviceMeta.userNamed`. */
  userNamed: z.boolean().optional(),
  location: z.string().nullable(),
  /** The room (D1089): `location` is its current name, DERIVED. `null` when unset or unknown. */
  locationId: z.string().nullable().optional(),
  /** Operator tags (D1054), kept on the device meta beside `location`. Absent = no tags. */
  tags: TagsFieldSchema.optional(),
  /** The tag ids (D1089); `tags` is their current names, DERIVED and read-only. */
  tagIds: z.array(z.string()).optional(),
  disabled: z.boolean(),
  parentDeviceId: z.number().nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  /** Provider-declared identifiers (D1059). See `DeviceMeta.identifiers`. */
  identifiers: DeviceIdentifiersSchema.optional(),
  /** The far end of the device's physical link (D1063). See `DeviceMeta.attachedIdentifiers`. */
  attachedIdentifiers: DeviceIdentifiersSchema.optional(),
  /** Optional upstream-system identity + rendering envelope. See
   *  `SourceInfo`. Present when the device has been persisted with a
   *  non-synthetic source identifier (HA entities, vendor MAC, …);
   *  omitted when the synthetic `{ id: stableId, system: addonId }`
   *  fallback is in effect. Persisted under
   *  `DeviceMeta.metadata.sourceInfo` — the field on this schema is
   *  the typed projection callers consume directly. */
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
   *  chosen child's re-sync/rename-stable `entityId`. See `DeviceMeta`. */
  primaryChildEntityId: z.string().nullable().optional(),
  /** Container-level layout hint: assigns child/accessory devices to named
   *  accordion sections (with optional intra-section order). See
   *  `DeviceMeta.childLayout`. Absent ⇒ no layout declared. */
  childLayout: z.array(ChildLayoutEntrySchema).readonly().optional(),
  /** The children a container stands for, most preferred first, by accessory
   *  `childKey`. Provider-declared. See `DeviceMeta.primaryChildPreference`. */
  primaryChildPreference: z.array(z.string()).readonly().optional(),
  /** The fold the provider declared (planning#1204); `appliedAt` once the operator applied it. */
  fold: ContainerFoldRecordSchema.optional(),
  /** The accessory `childKey`s this device absorbed through a fold: never spawned again. */
  foldedChildKeys: z.array(z.string()).readonly().optional(),
  /** The forms the provider listed at its last register (planning#1459). */
  formOptions: DeviceFormsDeclarationSchema.optional(),
  /** The operator's pick among them; absent = the provider's own rule. Core-owned. */
  formChoice: z.string().optional(),
  /** Semantic role string (`DeviceRole`) — propagated from the spawn pre-seed.
   *  Optional: only present for accessory children that carry a known role. */
  role: z.string().nullable().optional(),
  /** Operator-authored per-device display override. See `DeviceMeta.display`. */
  display: DeviceDisplayOverrideSchema.optional(),
  /** What the operator chose for the device's tile (planning#1420). Absent = automatic. */
  tileChoice: TileChoiceSchema.optional(),
})

/** ConfigUISchema passed through as unknown — mirrors device-provider's CreationSchemaOutputSchema */
const ConfigUISchemaOutput = z.unknown().nullable()

const StreamProbeResultSchema = z.object({
  streamId: z.string(),
  width: z.number().optional(),
  height: z.number().optional(),
  codec: z.string().optional(),
  fps: z.number().optional(),
  bitrateKbps: z.number().optional(),
})

// ── Re-export persistence schemas (for DeviceManagerApi / DevicePersistenceAddon consumers) ──

export const DeviceRegisterPayloadSchema = z.object({
  addonId: z.string(),
  stableId: z.string(),
  /** Pre-allocated numeric id from `allocateDeviceId`. The hub persists
   *  it alongside the meta record; callers never invent this value. */
  id: z.number(),
  type: z.string(),
  name: z.string(),
  /** Operator-organisational location label. Optional on register —
   *  the hub seeds `null` when omitted. */
  location: z.string().nullable().optional(),
  /** Soft-disabled flag. Optional on register — the hub seeds `false`. */
  disabled: z.boolean().optional(),
  parentDeviceId: z.number().nullable(),
  /** Optional semantic role — see `DeviceRole`. Driver authors pass this
   *  at register time when the device is an accessory with a known role. */
  role: z.string().nullable().optional(),
  /** Snapshot of `device.features` at registration time. Persisted in
   *  `DeviceMeta` so the hub can answer `getDevice` for forked-worker
   *  devices with the right `DeviceFeature[]` even when the live
   *  instance lives on a remote node. Re-published on every register
   *  call (workers re-register on init), so probe-driven updates
   *  (e.g. PTZ flag flipping after the abilities probe) propagate. */
  features: z.array(z.string()).optional(),
  config: z.record(z.string(), z.unknown()),
  /** Config paths the device's own schema DECLARES secret
   *  (`.meta({ secret: true })` — dotted, `[]` for array items, e.g.
   *  `connection.password`). Re-published on every register; the non-admin
   *  redaction withholds them at any depth (D783). Optional: an older runner
   *  omits it and the keyword backstop applies. */
  secretConfigPaths: z.array(z.string()).optional(),
  /** The fold this container declares (planning#1204), re-sent on every register.
   *  The device manager keeps it on the meta; `appliedAt` is never taken from here.
   *  Together with `forms` it is the provider's OWN rule: the operator's choice of form,
   *  held by the core, decides what is stored (planning#1459). */
  fold: ContainerFoldDeclarationSchema.optional(),
  /** The forms this device can take and the key its own rule picks (planning#1459), re-sent on every
   *  register. Absent ⇒ the device lists none; the device manager then keeps what it knew. */
  forms: DeviceFormsDeclarationSchema.optional(),
})

/** Where `previewDeviceOwner` says a new device would go. */
export const DeviceOwnerPreviewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('integration'), integrationId: z.string(), name: z.string() }),
  /** The addon has no integration yet: the hub creates its default one, with this name. */
  z.object({ kind: z.literal('create'), name: z.string() }),
  /** The addon has no integrations that bring devices, so its devices have no owner. */
  z.object({ kind: z.literal('none') }),
])
export type DeviceOwnerPreview = z.infer<typeof DeviceOwnerPreviewSchema>

/** Why the hub does not give a device its integration by itself. */
export const DeviceOwnerLeftReasonSchema = z.enum([
  /** The addon has several integrations and nothing says which one the device came from. */
  'several-integrations',
  /** The addon holds connections and single devices: it could be of either. */
  'connection-or-single',
  /** The integration it had is gone and may have been a connection: another one is not its. */
  'connection-gone',
  /** The addon needs an address or an account first: only the operator can make its integration. */
  'needs-integration',
  /** The integration it has belongs to another addon. */
  'other-addon',
  /** The integration it had is gone, and its addon declares no integration for its devices. */
  'no-integrations',
  /** Unknown for now: the addon has not started, or did not answer. */
  'addon-not-ready',
  /** Unknown: the addon is not installed on this hub. */
  'addon-not-installed',
  /** The device is being added right now. */
  'being-added',
])
export type DeviceOwnerLeftReason = z.infer<typeof DeviceOwnerLeftReasonSchema>

/** What the hub does about a device without a valid integration. */
export const DeviceOwnerRepairSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assign'), integrationId: z.string(), name: z.string() }),
  /** The addon has none: the hub creates its default one, with this name. */
  z.object({ kind: z.literal('create'), name: z.string() }),
  z.object({ kind: z.literal('none'), reason: DeviceOwnerLeftReasonSchema }),
])
export type DeviceOwnerRepair = z.infer<typeof DeviceOwnerRepairSchema>

/** One top-level device without a valid integration. */
export const DeviceOwnerIssueSchema = z.object({
  deviceId: z.number(),
  name: z.string(),
  addonId: z.string(),
  /** `unowned`: it has none. `gone`: the one it names no longer exists. `foreign`: it names one of another addon. */
  problem: z.enum(['unowned', 'gone', 'foreign']),
  /** The integration its row names now. */
  integrationId: z.string().nullable(),
  repair: DeviceOwnerRepairSchema,
})
export type DeviceOwnerIssue = z.infer<typeof DeviceOwnerIssueSchema>

/** Which top-level devices have no valid integration, and what the hub would do. Reading it writes nothing. */
export const DeviceOwnershipReportSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('answered'),
    /** When the hub starts repairing by itself (epoch ms); null until its first report is on record. */
    repairsFrom: z.number().nullable(),
    checked: z.number(),
    owned: z.number(),
    /** Addons that declare no integration for their devices (phones): not a fault. */
    byDeclaration: z.array(z.object({ addonId: z.string(), devices: z.number() })),
    issues: z.array(DeviceOwnerIssueSchema),
  }),
  /** The integrations or the devices could not be read: nothing is known, and nothing is written. */
  z.object({ status: z.literal('unreadable'), reason: z.string() }),
])
export type DeviceOwnershipReport = z.infer<typeof DeviceOwnershipReportSchema>

export const DeviceOwnershipRepairResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('answered'),
    assigned: z.array(z.object({ deviceId: z.number(), integrationId: z.string() })),
    failed: z.array(z.object({ deviceId: z.number(), error: z.string() })),
    /** The devices left as they were, each with its reason. */
    left: z.array(DeviceOwnerIssueSchema),
  }),
  z.object({ status: z.literal('unreadable'), reason: z.string() }),
])
export type DeviceOwnershipRepairResult = z.infer<typeof DeviceOwnershipRepairResultSchema>

/** The integration a device was added to. */
export const DeviceOwnerSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The hub created the integration for this device: the addon had none. */
  created: z.boolean(),
})
export type DeviceOwner = z.infer<typeof DeviceOwnerSchema>

/** What `adoptDevice` and `createDevice` answer: the device and the integration it went to. */
export const OwnedDeviceSummarySchema = DeviceSummarySchema.extend({
  /** Null only for an addon with no integrations that bring devices. */
  integration: DeviceOwnerSchema.nullable(),
})
export type OwnedDeviceSummary = z.infer<typeof OwnedDeviceSummarySchema>

/** One deleted device, kept by device-manager so an addon that missed the
 *  deletion can still learn of it (D865). Written by the delete path ONLY. */
export const DeviceTombstoneSchema = z.object({
  deviceId: z.number().int().positive(),
  /** Epoch ms the device was deleted. */
  deletedAt: z.number(),
  /** The addon that owned the device when it was deleted. */
  providerAddonId: z.string(),
})

export type DeviceTombstone = z.infer<typeof DeviceTombstoneSchema>

/** How long a tombstone stays readable. Past it, a device that was deleted
 *  and never cleaned is only reachable by the admin "clean data of deleted
 *  devices" action. */
export const DEVICE_TOMBSTONE_RETENTION_MS: number = 90 * 24 * 60 * 60 * 1000

/** Data held for one device that device-manager no longer knows. */
export const OrphanDeviceDataSchema = z.object({
  deviceId: z.number().int().positive(),
  /** Rows/files per store (`<addonId>:<store>`). */
  stores: z.record(z.string(), z.number().int().nonnegative()),
})

export type OrphanDeviceData = z.infer<typeof OrphanDeviceDataSchema>

export const CleanupDeletedDevicesResultSchema = z.object({
  /**
   * `skipped` — the absence check could not be trusted (a device-list read
   * failed or the two reads disagreed); nothing was listed or deleted.
   * `dry-run` — `devices` is what a confirmed run would delete.
   * `cleaned` — `devices` is what was deleted.
   */
  status: z.enum(['skipped', 'dry-run', 'cleaned']),
  reason: z.string().nullable(),
  devices: z.array(OrphanDeviceDataSchema),
  /** Implementers that could not be asked (their stores are not in `devices`). */
  unreachable: z.array(z.string()),
})

export type CleanupDeletedDevicesResult = z.infer<typeof CleanupDeletedDevicesResultSchema>

/** How one `device-removal-hook` implementer answered "what refers to this device". */
export const DeviceUseProviderSchema = z.object({
  addonId: z.string(),
  /** `failed` and `not-implemented` are never an empty list: the references are unknown. */
  read: z.enum(['ok', 'failed', 'not-implemented']),
  error: z.string().nullable(),
})

export type DeviceUseProvider = z.infer<typeof DeviceUseProviderSchema>

export const DeviceUseSchema = z.object({
  references: z.array(DeviceReferenceSchema),
  providers: z.array(DeviceUseProviderSchema),
})

export type DeviceUse = z.infer<typeof DeviceUseSchema>

/** An export the outside sees as a new device: the addon that has it, and its name. */
export const ExternalIdentityChangeSchema = z.object({ owner: z.string(), label: z.string() })
export type ExternalIdentityChange = z.infer<typeof ExternalIdentityChangeSchema>

export const DeviceRepointReportSchema = z.object({
  from: z.number().int().positive(),
  to: z.number().int().positive(),
  dryRun: z.boolean(),
  /** One entry per implementer asked, plus device-manager's own stores. */
  providers: z.array(DeviceUseProviderSchema),
  references: z.array(DeviceRepointedReferenceSchema),
  /** Per-device settings scopes of the source device: cleared with it, never copied by a re-point. */
  settingsLost: z.array(z.string()),
  /** Exports keyed on the device id: the outside app sees a new identity, its own routines break. */
  externalIdentityChange: z.array(ExternalIdentityChangeSchema),
})

export type DeviceRepointReport = z.infer<typeof DeviceRepointReportSchema>

/**
 * What one run of the container fold did (planning#1204). `refused` carries every
 * reason. `child-missing`: the declaration is there but the child it absorbs has not
 * registered yet (or is gone), not a block: the child's own register runs it again.
 * `reload-pending`: the child is folded and removed, but the provider still answered
 * the old type (an older build); the type follows once it is updated and reloaded.
 */
export const CONTAINER_FOLD_STATUSES = [
  'dry-run',
  'refused',
  'child-missing',
  'applied',
  'reload-pending',
  'already-applied',
] as const

export const ContainerFoldReportSchema = z.object({
  deviceId: z.number().int().positive(),
  status: z.enum(CONTAINER_FOLD_STATUSES),
  /** The child the parent absorbs; `null` when it was already gone or never found. */
  childDeviceId: z.number().int().positive().nullable(),
  /** The type the fold makes the parent; `null` without a declaration. */
  declaredType: z.string().nullable(),
  /** After the reload: does the parent carry the declared type? `null` before an apply. */
  typeMatches: z.boolean().nullable(),
  refusals: z.array(DeviceFormReasonSchema).readonly(),
  /** The dry-run or real re-point of the child's references; `null` when no child was resolved. */
  repoint: DeviceRepointReportSchema.nullable(),
  /**
   * A dry run only: what names the child, or is its own, and goes with it because nothing moves it
   * (a widget of a dashboard, the access of a person, its tags, its name in templates).
   */
  lost: z.array(DeviceFormThingSchema).readonly().optional(),
  /** A dry run only: the owners that could not say what they hold of the child. */
  unread: z.array(z.string()).readonly().optional(),
})

export type ContainerFoldReport = z.infer<typeof ContainerFoldReportSchema>

/**
 * The way back of a folded device (planning#1462): what is created, which references move to it,
 * which stay and why, and what the fold already lost. The device keeps its id, its name, its room
 * and the history recorded while it was folded.
 */
export const DeviceFormBackSchema = z.object({
  /** The form the device leaves. */
  from: z.string(),
  /** The child device that is created again, with a new id. */
  creates: z.object({
    key: z.string(),
    type: z.enum(DeviceType),
    label: z.string(),
    stableId: z.string(),
  }),
  moves: z.array(DeviceRepointedReferenceSchema).readonly(),
  stays: z.array(DeviceFormStaySchema).readonly(),
  /** The ids of the addons that could not say what names the device and hold nothing up: what they keep is not in `stays`, and does not move. */
  unread: z.array(z.string()).readonly(),
  /** `false`: the fold kept no full record of what it moved, so a reference may stay although it was the child's. */
  recorded: z.boolean(),
  /** The addons whose settings of the child were dropped when it was folded: they do not come back. The settings its own integration keeps are in `moves`. */
  lost: z.array(z.string()).readonly(),
  /** Exports that see a new device, because the exported id is derived from the device id. One that keeps its identity is not listed. */
  externalIdentityChange: z.array(ExternalIdentityChangeSchema).readonly(),
  /** The created child, once it exists; `null` in a preview. */
  childDeviceId: z.number().int().positive().nullable(),
})

export type DeviceFormBack = z.infer<typeof DeviceFormBackSchema>

/**
 * What `setForm` answers (planning#1459). `refused` carries every reason, the
 * fold's own and the form's, and nothing was stored. `dry-run` stored nothing by
 * construction. `applied` stored the choice. `pending` stored it too, but a step is
 * still waiting (`refusals` says for what); the hub finishes it by itself, also after a
 * restart.
 */
export const SetDeviceFormResultSchema = z.object({
  status: z.enum(['dry-run', 'refused', 'applied', 'pending']),
  /** The choice now stored: the key asked for once applied, what was there before otherwise. */
  choice: z.string().nullable(),
  refusals: z.array(DeviceFormReasonSchema).readonly(),
  /** The fold's report: what moves, what is lost, what refuses. `null` when no fold was judged. */
  report: ContainerFoldReportSchema.nullable(),
  /** The way back, for a device that is folded now; it happens before `report`. `null` otherwise. */
  back: DeviceFormBackSchema.nullable(),
  /** Names this preview: pass it to the apply, which refuses when the state changed since. */
  stamp: z.string().nullable(),
})

export type SetDeviceFormResult = z.infer<typeof SetDeviceFormResultSchema>

export const DeviceRemovePayloadSchema = z.object({
  deviceId: z.number(),
})

export const DevicePersistConfigPayloadSchema = z.object({
  deviceId: z.number(),
  data: z.record(z.string(), z.unknown()),
  /** The paths the device's schema declares secret (D783), when the caller
   *  knows them — those values are kept in the keychain, not the blob (D787).
   *  Absent: the paths the device last reported at `registerDevice` apply. */
  secretConfigPaths: z.array(z.string()).optional(),
})

// ── Capability definition ─────────────────────────────────────────────────────

/** What a migration actually did, per switch. `unreachable` is a first-class
 *  answer: a camera that could not be asked is not a camera that was silenced. */
export const MigrateSwitchOutcomeSchema = z.enum(['off', 'on', 'not-offered', 'unreachable'])

export const MigrateSwitchReportSchema = z.object({
  deviceId: z.number(),
  switchId: CameraSwitchIdSchema,
  outcome: MigrateSwitchOutcomeSchema,
  detail: z.string().optional(),
})

export const MigrateDeviceResultSchema = z.object({
  sourceId: z.number(),
  targetId: z.number(),
  switches: z.array(MigrateSwitchReportSchema).readonly(),
  /** Switches that could NOT be turned off on the source. Empty is the only
   *  value meaning the replaced hardware is quiet. */
  sourceStillLive: z.array(CameraSwitchIdSchema).readonly(),
  swapped: z.boolean(),
  /** The keychain half of the swap (D339): the secrets the swapped config's
   *  markers name moved with it. Refs only, never values. */
  secretScopes: z.object({
    exchanged: z.boolean(),
    markersRepointed: z.number().int(),
    refsAtSource: z.array(z.string()).readonly(),
    refsAtTarget: z.array(z.string()).readonly(),
  }),
})

/** What `repairMigrationSecrets` found and did: counts and refs, never values. */
export const MigrationSecretRepairSchema = z.object({
  outcome: z.enum(['repaired', 'would-repair', 'nothing-to-repair']),
  markersRepointedAtA: z.number().int(),
  markersRepointedAtB: z.number().int(),
  refsNowAtA: z.array(z.string()).readonly(),
  refsNowAtB: z.array(z.string()).readonly(),
})

/** What happened to ONE switch on ONE device during a migration. */
export type MigrateSwitchOutcome = z.infer<typeof MigrateSwitchOutcomeSchema>
export type MigrateSwitchReport = z.infer<typeof MigrateSwitchReportSchema>
/** Templates one `renderDeviceTemplates` / `checkDeviceTemplates` call carries. */
export const DEVICE_TEMPLATES_PER_CALL_MAX = 64

/** The wire shape a `deviceManager.migrateDevice` caller renders. Inferred
 *  rather than restated so a client cannot drift from the report it displays. */
export type MigrateDeviceResult = z.infer<typeof MigrateDeviceResultSchema>

/** Devices an assistant may adopt in one call: a pick, never a bulk import (planning#1455). */
/** How many devices one camera-link call may add or remove (planning#1455). */
export const LINK_PICK_LIMIT = 20

/** Devices added to / removed from ONE camera's linked set, by explicit id. Only what is named
 *  is linked: a container is refused (its linkable children are listed), never expanded. */
export const LinkDevicesInputSchema = z
  .object({
    cameraId: z.number().int().positive(),
    add: z.array(z.number().int().positive()).max(LINK_PICK_LIMIT).default([]),
    remove: z.array(z.number().int().positive()).max(LINK_PICK_LIMIT).default([]),
  })
  .refine((v) => v.add.length + v.remove.length > 0, { message: 'name at least one device' })
export type LinkDevicesInput = z.input<typeof LinkDevicesInputSchema>

const LinkedPickNameSchema = z.object({ deviceId: z.number(), name: z.string() })

export const LinkDevicesPreviewSchema = z.object({
  summary: z.string(),
  cameraName: z.string(),
  adds: z.array(LinkedPickNameSchema),
  removes: z.array(LinkedPickNameSchema),
  alreadyLinked: z.array(z.number()),
  notLinked: z.array(z.number()),
})
export type LinkDevicesPreview = z.infer<typeof LinkDevicesPreviewSchema>

export const LinkDevicesResultSchema = z.object({ linkedDeviceIds: z.array(z.number()) })

/** A device placed in an area, by area name or id (planning#1455). `create` is the explicit ask to
 *  MAKE the area when no area has that name; without it an unknown name is refused. */
export const PlaceDeviceInputSchema = z.object({
  deviceId: z.number(),
  area: z.string().trim().min(1),
  create: z.object({ parent: z.string().trim().min(1).nullable() }).optional(),
})
export type PlaceDeviceInput = z.infer<typeof PlaceDeviceInputSchema>

export const PlaceDevicePreviewSchema = z.object({
  summary: z.string(),
  deviceName: z.string(),
  from: z.string().nullable(),
  to: z.string(),
  createsArea: z.boolean(),
  cascadesToDevices: z.number(),
})
export type PlaceDevicePreview = z.infer<typeof PlaceDevicePreviewSchema>

export const PlaceDeviceResultSchema = z.object({ areaId: z.string(), createdArea: z.boolean() })

/** An existing area moved under another existing area (a zone), or made a root with `parent: null`. */
export const PlaceAreaInputSchema = z.object({
  area: z.string().trim().min(1),
  parent: z.string().trim().min(1).nullable(),
})
export type PlaceAreaInput = z.infer<typeof PlaceAreaInputSchema>

export const PlaceAreaPreviewSchema = z.object({
  summary: z.string(),
  from: z.string(),
  to: z.string(),
})
export type PlaceAreaPreview = z.infer<typeof PlaceAreaPreviewSchema>

export const ADOPTION_PICK_LIMIT = 20

/** The devices a person picked in an integration's candidate list, by their native ids. */
export const AdoptionPickInputSchema = z.object({
  addonId: z.string().min(1),
  integrationId: z.string().min(1),
  /** Explicit ids only; the list is bounded and there is no "all". */
  childNativeIds: z.array(z.string().min(1)).min(1).max(ADOPTION_PICK_LIMIT),
  /** The discovery granularity the ids belong to; absent = devices. */
  filter: z.string().optional(),
})
export type AdoptionPickInput = z.infer<typeof AdoptionPickInputSchema>

/** One picked id, as the person would read it. */
export const AdoptionPickPreviewItemSchema = z.object({
  childNativeId: z.string(),
  name: z.string(),
  type: z.string(),
  /** `already-adopted` ids are skipped by the adoption, not an error. */
  status: z.enum(['adoptable', 'already-adopted']),
  /** The Dominevo device of an already adopted id. */
  deviceId: z.number().int().nonnegative().nullable(),
})
export const AdoptionPickPreviewSchema = z.object({
  integrationId: z.string(),
  items: z.array(AdoptionPickPreviewItemSchema).readonly(),
})

export const AdoptionPickResultSchema = AdoptionAdoptResultSchema.extend({
  /** Picked ids that were already adopted and so were left alone. */
  alreadyAdopted: z.array(z.string()).readonly(),
})

export const deviceManagerCapability = {
  name: 'device-manager',
  scope: 'system',
  mode: 'singleton',
  // The camera's linked devices, as an extension slot (D648) — their only
  // editor since D655; see the module docblock.
  extensionSlots: [LINKED_DEVICES_SLOT],
  methods: {
    // ── Persistence (migrated from device-persistence) ────────────────────────

    /** Reserve (or re-resolve) a progressive numeric id for `(addonId, stableId)`.
     *  Idempotent: returns the existing id if one is already persisted for the
     *  pair. Callers invoke this before `registerDevice` so the live IDevice
     *  can bind `id` at construction time through `DeviceContext.id`. */
    allocateDeviceId: method(
      z.object({
        addonId: z.string(),
        stableId: z.string(),
        /**
         * The form the operator picked when adopting this device (planning#1459): stored on a
         * row that is CREATED here, so it is known at the device's first register and the
         * child is never built. Ignored for a device that already exists: its pick is its own.
         */
        formChoice: z.string().min(1).optional(),
      }),
      z.object({ id: z.number() }),
      { kind: 'mutation' },
    ),

    /**
     * Replace a camera: the new hardware inherits the number the system knows.
     *
     * Everything general about a camera is keyed on the numeric id and nothing
     * else — the recording path on disk, the hour ledger, the media store, zone
     * ownership, and all four ecosystem exports. So a replacement moves the
     * NUMBER rather than the work, and the operator keeps their footage, their
     * rules and their integrations.
     *
     * Both cameras are switched off first, then the identities are exchanged
     * (children follow their parent), then the target — now answering on the
     * inherited number — is switched back on.
     *
     * **A switch that could not be written is REPORTED, not swallowed.** The
     * source is characteristically broken, and two of the eight switches write
     * the camera itself, so on a dead one they cannot be written at all.
     * `sourceStillLive` names what stayed live; empty is the only value that
     * means the old hardware is quiet. The migration proceeds either way —
     * refusing would refuse the case this exists for.
     *
     * **Safe to retry.** A duplicate call while a migration involving either
     * device is in flight is REFUSED, never queued; a repeat of a swap that
     * already completed (matched against the `addonId`/`stableId` fingerprint
     * the swap left on the rows, within 15 min) is a no-op returning the
     * original report. A blind re-run can no longer silently undo the
     * migration it retried.
     */
    migrateDevice: method(
      z.object({ sourceId: z.number(), targetId: z.number() }),
      MigrateDeviceResultSchema,
      {
        kind: 'mutation',
        auth: 'admin',
        /*
         * A migration is minutes, not seconds, and the forward must wait for
         * it (same reasoning as `server-management.applyServerUpdate`).
         * Measured 2026-09-01: a full cycle ran ~3.5 min under the 60 s
         * default; the caller died with `UND_ERR_HEADERS_TIMEOUT` and its
         * retry ran a SECOND swap — two swaps cancel out, and with different
         * timing two cameras keep each other's identity. Budget for the worst
         * case (dead source camera): 3 switch phases × 7 forwarded writes ×
         * the 15 s per-write bound (`SWITCH_WRITE_TIMEOUT_MS`, ~5.3 min) +
         * 2 broker forgets (≤60 s each) + the two per-device reloads
         * (concurrent, each ≤ the `deviceProvider.reloadDevice` 3 min bound;
         * a reload that fails adds its addon's fallback restart). Keep this
         * ABOVE that sum — a forward that gives up before the handler answers
         * is what turned one migration into two.
         */
        timeoutMs: 12 * 60_000,
      },
    ),

    /**
     * Repair a pair a migration left with CROSSED secrets (it ran before the keychain followed the
     * config): each device's config carries markers naming the OTHER device's keychain scope, so
     * removing the leftover device would delete the migrated camera's password. Brings every such
     * value under the number whose config holds it, through staged copies (stage, point both
     * configs at the stage, write the end refs, point at them, delete the stage), so a crash at any
     * step is re-run to the right end state. A pair crossed on one side only is repaired field by
     * field. Idempotent; `apply: false` (the default) is a dry run that reports counts only. Refs
     * only, never values.
     *
     * See D339.
     */
    repairMigrationSecrets: method(
      z.object({
        deviceA: z.number().int(),
        deviceB: z.number().int(),
        apply: z.boolean().default(false),
      }),
      MigrationSecretRepairSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Register a device in the DB + in-memory registry. Called by DeviceManagerApi.register(). */
    registerDevice: method(DeviceRegisterPayloadSchema, z.void(), {
      kind: 'mutation',
    }),

    /** Remove a device from the DB + in-memory registry. Called by DeviceManagerApi.remove(). */
    removeDevice: method(DeviceRemovePayloadSchema, z.void(), {
      kind: 'mutation',
    }),

    /** Persist device config blob. Called by DeviceConfig.set/setAll(). */
    //
    // `persistConfig` / `loadConfig` / `loadRuntimeState` are the DEVICE
    // RESTORE path — the raw persisted blob, the camera `password` in
    // plaintext included (D634 r3). Only a device provider's `ctx.api` calls
    // them, and that never enters the tRPC router; `getDevice` & co. already
    // redact the same blob for a non-admin, so a `protected` sibling that
    // returns it whole was the same leak through another door.
    persistConfig: method(DevicePersistConfigPayloadSchema, z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Load persisted config for a device. Called at restore time. */
    loadConfig: method(z.object({ deviceId: z.number() }), z.record(z.string(), z.unknown()), {
      auth: 'admin',
    }),

    /** Load persisted runtime state. Called at device adopt time. */
    loadRuntimeState: method(
      z.object({ deviceId: z.number() }),
      z.record(z.string(), z.unknown()),
      { auth: 'admin' },
    ),

    /** Load operator-organisational meta surface for a device. Called by
     *  the kernel proxy to populate `DeviceContext.deviceMeta` before
     *  the device class constructor runs. Returns `null` when the id
     *  doesn't resolve to a persisted row. */
    loadMeta: method(z.object({ deviceId: z.number() }), DeviceMetaSchema.nullable()),

    /** Update the operator-edited display name. Persists to the meta
     *  row + emits `EventCategory.DeviceMetaChanged`. As an assistant tool: show the
     *  preview to the user and wait for their yes before confirming. */
    setName: method(
      z.object({
        deviceId: z.number(),
        /** The operator's display name: trimmed, never empty (a blank name is not a rename). */
        name: z.string().trim().min(1),
        /**
         * Absent or true: an operator rename, which stamps `userNamed`.
         * False: the system copying a block name onto the device. That write
         * must not look like the operator's, or the next reconcile freezes it.
         */
        stampUserNamed: z.boolean().optional(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'admin',
        mcp: {
          tool: 'configure_rename_device',
          effect: 'write',
          toolset: 'configure',
          // The dry run shows the device as it is now, and refuses an unknown one.
          preview: { method: 'getDevice' },
          // The system's own block-name write is not an assistant's to make.
          omit: ['stampUserNamed'],
        },
      },
    ),

    /**
     * Set the device's template alias. The refusal is a typed reason in the answer, never a thrown
     * string: `empty | too-long | grammar | reserved | taken` (`takenBy` names the device that owns
     * it). Idempotent for the device's own current alias.
     *
     * See D1021.
     */
    setAlias: method(
      z.object({ deviceId: z.number(), alias: z.string() }),
      z.discriminatedUnion('ok', [
        z.object({ ok: z.literal(true), alias: DeviceAliasSchema }),
        z.object({
          ok: z.literal(false),
          reason: z.enum(['empty', 'too-long', 'grammar', 'reserved', 'taken']),
          takenBy: z.number().optional(),
        }),
      ]),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Render device value templates. The ONE door every consumer uses: an action step, a scheduler
     * point, a notification rule, a generated automation block. Admin-only (an in-process block
     * carries the mesh principal): it reads device state by alias, so a non-admin never calls it
     * directly. `allowedDeviceIds` is the set the END caller was proven to see; a template naming
     * another device answers `out-of-scope`. Answers are index-aligned with `templates`.
     *
     * See D1021.
     */
    renderDeviceTemplates: method(
      z.object({
        templates: z.array(DeviceTemplateSchema).max(DEVICE_TEMPLATES_PER_CALL_MAX),
        allowedDeviceIds: z.array(z.number().int()).optional(),
        /** The device `camera` names in the texts, and the values the caller knows of it. */
        thisDevice: DeviceTemplateThisDeviceSchema.optional(),
      }),
      z.object({ results: z.array(DeviceTemplateRenderSchema) }),
      { auth: 'admin' },
    ),

    /**
     * Vet templates without rendering them: the syntax refusal, or the devices
     * each names and whether `allowedDeviceIds` covers them. The save door and
     * the run-time scope check both ask this.
     */
    checkDeviceTemplates: method(
      z.object({
        templates: z.array(z.string()).max(DEVICE_TEMPLATES_PER_CALL_MAX),
        allowedDeviceIds: z.array(z.number().int()).optional(),
        thisDevice: DeviceTemplateThisDeviceSchema.optional(),
      }),
      z.object({
        results: z.array(
          z.discriminatedUnion('ok', [
            z.object({
              ok: z.literal(true),
              aliases: z.array(
                z.object({
                  alias: z.string(),
                  deviceId: z.number().int().nullable(),
                  allowed: z.boolean(),
                  /** The fields the text reads on this alias, as written (`temperature`, `cap.field`). */
                  reads: z.array(z.string()),
                }),
              ),
              /** Whether the text reads the clock (`now`): it changes every minute. */
              readsClock: z.boolean(),
            }),
            z.object({
              ok: z.literal(false),
              refusal: DeviceTemplateRefusalSchema,
            }),
          ]),
        ),
      }),
      { auth: 'admin' },
    ),

    /** Update the operator-organisational location label. `null`
     *  clears it. Legacy: an id or name that is an area sets the device's `areaId`
     *  (use `setDeviceArea`); only a name no area owns falls to the legacy room. */
    setLocation: method(
      z.object({
        deviceId: z.number(),
        /** The room by TEXT: accepted for one release, resolved through `ensureRoom` (D1089). */
        location: z.string().nullable().optional(),
        /** The room by id (D1089); wins over `location`. `null` clears it. */
        locationId: z.string().nullable().optional(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Replace the operator tags of one device. The list is normalised on write (trimmed,
     * deduplicated case-insensitively); `[]` clears them. Tags are not inherited: unlike
     * `setLocation`, nothing cascades to descendants.
     *
     * See D1054.
     */
    setTags: method(
      z.object({
        deviceId: z.number(),
        /** Tags by TEXT: accepted for one release, resolved through `ensureTag` (D1089). */
        tags: TagsFieldSchema.optional(),
        /** Tags by id (D1089); wins over `tags`. */
        tagIds: z.array(z.string()).max(20).optional(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Update the device type. Writes the meta row, emits a
     *  `DeviceMetaChanged` event. Used by the kernel to apply
     *  `initialMeta.type` before device construction so the device
     *  constructs with its real type instead of the allocateDeviceId
     *  placeholder `'generic'`. */
    setType: method(z.object({ deviceId: z.number(), type: z.enum(DeviceType) }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Give a device that has no owner its integration (and its descendants with it). Called by
     *  the kernel's `create()` pre-seed path when `initialMeta.integrationId` is set. The same
     *  owner is a no-op; an integration that does not exist or cannot hold the device, and a
     *  device another integration already owns, are refused. A child gets the integration of its
     *  parent, whatever is asked: `parentDeviceId` names it while the child's own row does not
     *  yet. A move is `moveToIntegration`.
     *
     *  See D1256. */
    setIntegrationId: method(
      z.object({
        deviceId: z.number(),
        integrationId: z.string(),
        parentDeviceId: z.number().nullable().optional(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Move a top-level device, with its descendants, to another integration of its addon. The
     *  only way to change an owner once it is set.
     *
     *  See D1256. */
    moveToIntegration: method(
      z.object({ deviceId: z.number(), integrationId: z.string().min(1) }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Which integration a device of `addonId` would be added to, creating nothing. A device that
     *  cannot be added is refused with the same reason `adoptDevice` and `createDevice` give.
     *
     *  See D1256. */
    previewDeviceOwner: method(
      z.object({ addonId: z.string(), integrationId: z.string().min(1).optional() }),
      DeviceOwnerPreviewSchema,
      { auth: 'admin' },
    ),

    /** The top-level devices without a valid integration, and what the hub would do about each.
     *  Writes nothing.
     *
     *  See D1259. */
    ownershipReport: method(z.void(), DeviceOwnershipReportSchema, { auth: 'admin' }),

    /** Give every device without a valid integration the one it can only belong to; of one addon when
     *  named. A device that could belong to several is left as it is. For the whole hub it also ends
     *  the wait before the hub repairs by itself. `unownedOnly`: leave the devices whose row names an
     *  integration, even one that is gone (the delete of an integration claims with it).
     *
     *  See D1259. */
    repairOwnership: method(
      z.object({
        addonId: z.string().min(1).optional(),
        unownedOnly: z.boolean().optional(),
      }),
      DeviceOwnershipRepairResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Stamp (or update) the soft-link device id on the device's meta
     *  row. Called by the kernel `create()` pre-seed when
     *  `initialMeta.linkDeviceId !== undefined`. Idempotent. */
    setLinkDeviceId: method(
      z.object({ deviceId: z.number(), linkDeviceId: z.number().nullable() }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Set (or clear, `userId: null`) the owner of a device. An owned device is visible only to its
     * owner, administrators and the people it is shared with.
     *
     * See planning#946.
     */
    setOwner: method(z.object({ deviceId: z.number(), userId: z.string().nullable() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Set (or clear) the durable primary-child override on a CONTAINER
     *  device's meta row, keyed on the chosen child's re-sync/rename-stable
     *  `entityId`. Unlike `setLinkDeviceId` (numeric child id, goes stale on
     *  re-sync), this survives a re-sync that reallocates the child's numeric
     *  id. `null` clears the override → priority default. Idempotent. */
    setPrimaryChildEntityId: method(
      z.object({
        deviceId: z.number(),
        primaryChildEntityId: z.string().nullable(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Set (or replace) the container-level `childLayout` on a device's meta
     *  row — assigns specific child/accessory devices to named accordion
     *  sections (with optional intra-section order). Mirrors
     *  `setPrimaryChildEntityId`; the layout is parent-only. Persisted,
     *  projected, and preserved across re-register/restore. Idempotent. */
    setChildLayout: method(
      z.object({
        deviceId: z.number(),
        childLayout: z.array(ChildLayoutEntrySchema).readonly(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Set (or replace) a container's provider-declared primary-child
     *  preference: accessory `childKey`s, most preferred first. Mirrors
     *  `setChildLayout`; the operator's `primaryChildEntityId` still wins.
     *  Persisted, projected, and preserved across re-register/restore. Idempotent. */
    setPrimaryChildPreference: method(
      z.object({
        deviceId: z.number(),
        primaryChildPreference: z.array(z.string()).readonly(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Set (or clear) the per-device display override on the meta row. Mirrors
     *  `setChildLayout` persistence; `null` clears the override entirely. The
     *  override unit(s) are normalized (`normalizeUnit`) at write so the render
     *  path's `UNIT_TABLE` lookups always hit canonical spellings. Persisted,
     *  projected, and preserved across re-register/restore. Idempotent. */
    setDisplay: method(
      z.object({
        deviceId: z.number(),
        display: DeviceDisplayOverrideSchema.nullable(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Store (or clear, with `null`) the operator's tile choice of a device (planning#1420). The keys
     *  are validated by `deviceTiles.setTileChoice`, the only caller: server-internal, never on the
     *  router, so there is one validation path. */
    setTileChoice: method(
      z.object({ deviceId: z.number(), tileChoice: TileChoiceSchema.nullable() }),
      z.void(),
      { kind: 'mutation', auth: 'admin', internal: true },
    ),

    /** Read the operator-authored per-role display defaults (unit/precision/
     *  icon), keyed by `DeviceRole` string. Empty record when none set. */
    getRoleDisplayDefaults: method(
      z.object({}),
      z.object({ defaults: z.record(z.string(), RoleDisplayDefaultSchema) }),
      { role: 'baseline', kind: 'query' },
    ),

    /** Replace the per-role display defaults whole-record (full replace — the
     *  caller sends the complete map). Override unit(s) are normalized at write.
     *  Not per-device, so nothing is emitted; the UI invalidates its own query
     *  on mutate. */
    setRoleDisplayDefaults: method(
      z.object({ defaults: z.record(z.string(), RoleDisplayDefaultSchema) }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * The readable state fields of one device, per capability: what a picker offers as a source,
     * for example when composing a device from others. Capabilities without a state are omitted. A
     * capability that holds a list of items (e.g. consumables) also gives the fields of each item,
     * marked `item: true`, plus the `itemArray` descriptor. `includeSynthesizable: true` adds the
     * capabilities the device does not have yet but that fit its type and can start empty.
     *
     * The source of a composition recipe: every field listed here, a composed device can read.
     */
    getWireableFields: method(
      z.object({
        deviceId: z.number(),
        includeSynthesizable: z.boolean().optional(),
      }),
      z.object({
        caps: z
          .array(
            z.object({
              cap: z.string(),
              fields: z
                .array(
                  z.object({
                    path: z.string(),
                    kind: z.enum(['string', 'number', 'boolean', 'enum', 'union']),
                    unionMembers: z.array(z.enum(['string', 'number', 'boolean'])).optional(),
                    enumValues: z.array(z.string()).optional(),
                    item: z.boolean().optional(),
                    quantity: ReadingQuantitySchema.optional(),
                  }),
                )
                .readonly(),
              itemArray: z.object({ path: z.string(), keyField: z.string() }).optional(),
            }),
          )
          .readonly(),
      }),
      { kind: 'query' },
    ),

    /** Stamp (or update) the semantic role on the device's meta row.
     *  Called by the kernel's `create()` / `spawnAccessoryChild` pre-seed
     *  path when `initialMeta.role` is set (analogous to `setIntegrationId`).
     *  Idempotent. `null` explicitly clears a previous role. */
    setRole: method(z.object({ deviceId: z.number(), role: z.string().nullable() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Batched meta pre-seed — applies every provided field to the device's
     *  meta row in ONE settings round-trip (one lock acquisition, one
     *  `deviceMeta` write) and emits one `DeviceMetaChanged` event per field
     *  that was supplied. Each field carries the SAME semantics as its
     *  individual setter (`setName` / `setLocation` / `setType` /
     *  `setIntegrationId` / `setLinkDeviceId` / `setRole`) — omitted fields are
     *  left untouched; `null` clears `location` / `linkDeviceId` / `role`.
     *  Idempotent. Used by the kernel's `spawnAccessoryChild` flow to collapse
     *  the per-child meta pre-seed (4-6 individual setter calls) into one,
     *  which is the dominant cost when reconciling a many-entity container. */
    applyInitialMeta: method(
      z.object({
        deviceId: z.number(),
        name: z.string().optional(),
        location: z.string().nullable().optional(),
        locationId: z.string().nullable().optional(),
        tags: TagsFieldSchema.optional(),
        tagIds: z.array(z.string()).max(20).optional(),
        type: z.enum(DeviceType).optional(),
        integrationId: z.string().optional(),
        linkDeviceId: z.number().nullable().optional(),
        role: z.string().nullable().optional(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Patch the device's hardware-identity metadata blob. Merges
     *  `patch` over the current blob (shallow). Value `null` for a
     *  given key removes that key. Drivers populate factual fields
     *  on first probe (model / firmware / mac / sn / uid); operators
     *  can override or augment via the Device Info tab. */
    setMetadata: method(
      z.object({
        deviceId: z.number(),
        patch: z.record(z.string(), z.unknown()),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Declare the device's identifiers — the typed, normalised keys (`mac`, `serial`,
     * `machine-uuid`, `vendor-uid`, `hostname`, `ip`) a later step matches across integrations.
     * Each kind is REPLACED by what this call says (absent = read and found absent, removed) EXCEPT
     * the kinds listed in `unread` — the reads that FAILED this time — which keep their stored
     * value. An unchanged value keeps its first `readAt`; a call that changes nothing writes and
     * emits nothing. `null` clears every read kind. Accepted only from the provider that OWNS the
     * device: the caller stamp the transport sets (`callerAddonId`) must equal the row's `addonId`,
     * so an operator session — which carries no stamp — is refused. Build the value with
     * `normaliseIdentifiers` (`@dominevo/types`); a device calls it through
     * `BaseDevice.declareIdentifiers`.
     *
     * See D1059.
     */
    setIdentifiers: method(
      z.object({
        deviceId: z.number(),
        identifiers: DeviceIdentifiersSchema.nullable(),
        /** Kinds the provider tried to read and could not: their stored value is kept. */
        unread: z.array(DeviceIdentifierKeySchema).optional(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Devices of DIFFERENT integrations that may be the same physical device. Read-only, links
     * nothing. Every pair that shares a strong identifier, with the identifiers they share and a
     * confidence: `auto` (two strong kinds, or `mac` + `ip`), `proposal` (one strong kind). Weak
     * identifiers alone never make a pair, nor do two devices of one integration. The answer is
     * `unknown` until the identifiers have been loaded after a start (never an empty list);
     * `undeclaredDeviceIds` are the devices whose identity is unknown, never "no match".
     *
     * See planning#593.
     */
    listIdentityCandidates: method(z.object({}), IdentityCandidatesSchema, {
      kind: 'query',
      auth: 'admin',
    }),

    /**
     * Declare the identity of the device at the FAR END of this device's physical link — a PoE
     * port's wired client: its MAC, its IP. Same owner check, normalisation and merge as
     * `setIdentifiers` (`unread` keeps the stored value), its own column. It never makes the two
     * devices the same device: it feeds directional identity links only.
     *
     * See D1063, D1059.
     */
    setAttachedIdentifiers: method(
      z.object({
        deviceId: z.number(),
        identifiers: DeviceIdentifiersSchema.nullable(),
        /** Kinds the provider tried to read and could not: their stored value is kept. */
        unread: z.array(DeviceIdentifierKeySchema).optional(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Identity links: `proposed`, `linked` and `dismissed` relations between devices of different
     * integrations, decided from their declared identifiers. With `deviceId`, only the links naming
     * that device. `not-loaded` until the links have been read — never an empty list.
     *
     * See D1063.
     */
    listIdentityLinks: method(
      z.object({ deviceId: z.number().int().optional() }),
      IdentityLinksReadSchema,
      { kind: 'query', auth: 'admin' },
    ),

    /** Confirm a `proposed` link: it becomes `linked` by the operator and its
     *  default contributions are added. Refused by name when the link is unknown
     *  or not `proposed`. */
    confirmIdentityLink: method(
      z.object({ linkId: z.string().min(1) }),
      IdentityLinkDecisionSchema,
      {
        kind: 'mutation',
        auth: 'admin',
      },
    ),

    /** Dismiss a `proposed` link: sticky, never proposed again. */
    dismissIdentityLink: method(
      z.object({ linkId: z.string().min(1) }),
      IdentityLinkDecisionSchema,
      {
        kind: 'mutation',
        auth: 'admin',
      },
    ),

    /** Unlink a `linked` link: it becomes `dismissed` (sticky) and its stamped
     *  contributions are removed. */
    unlinkIdentity: method(z.object({ linkId: z.string().min(1) }), IdentityLinkDecisionSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Relink a `dismissed` link: it becomes `linked` by the operator and its
     *  default contributions are added, exactly as on a confirm. Refused by name
     *  when the link is unknown (`unknown-link`), not dismissed (`wrong-state`),
     *  or its devices no longer declare the pair (`evidence-gone`). */
    relinkIdentity: method(z.object({ linkId: z.string().min(1) }), IdentityLinkDecisionSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /**
     * Create the room named `name`, or return the one that has it (trimmed, case-insensitive): the
     * "type a new name in the picker" flow is one call. A new room gets a random id.
     *
     * See D1089.
     */
    ensureRoom: method(z.object({ name: RoomNameSchema }), RoomSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Every room record, sorted by `order` then name. A room with no device is listed. */
    listRooms: method(z.void(), z.array(RoomSchema), { role: 'baseline' }),

    /** ONE write to ONE record: rename, restyle, describe, move to a zone. A field
     *  left out is kept, `null` clears it. A rename onto the name another room
     *  has is refused (`room-name-taken`); merge by moving devices instead. No
     *  device is rewritten. Unknown id is refused (`room-not-found`). */
    updateRoom: method(z.object({ id: z.string().min(1), patch: RoomPatchSchema }), RoomSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Delete a room and clear every reference to it in one server operation:
     *  its devices read as having no room. Idempotent. */
    deleteRoom: method(z.object({ id: z.string().min(1) }), z.object({ cleared: z.number() }), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Every area, sorted by `order` then name. An area with no device is listed. */
    listAreas: method(z.void(), z.array(AreaSchema), {
      role: 'baseline',
      mcp: { tool: 'configure_list_areas', effect: 'read', toolset: 'configure' },
    }),

    /** Dry run of `placeDeviceInArea`: the device, where it is now, where it would go, whether an
     *  area would be made and how many descendant devices move with it. An unknown area name is
     *  refused with the closest existing names, unless `create` was asked for. */
    previewPlaceDevice: method(PlaceDeviceInputSchema, PlaceDevicePreviewSchema, {
      auth: 'admin',
    }),

    /** Put ONE device in an area (a zone or a room) by the area's name or id. Show the preview to
     *  the user and wait for their yes before confirming. An unknown area is refused with the
     *  closest names; making one needs the explicit `create` input shown in the preview. */
    placeDeviceInArea: method(PlaceDeviceInputSchema, PlaceDeviceResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      mcp: {
        tool: 'configure_place_device',
        effect: 'write',
        toolset: 'configure',
        preview: { method: 'previewPlaceDevice' },
      },
    }),

    /** Dry run of `placeAreaUnder`: the area's path now and after the move; a cycle or an unknown
     *  area or parent is refused. */
    previewPlaceArea: method(PlaceAreaInputSchema, PlaceAreaPreviewSchema, { auth: 'admin' }),

    /** Move an existing area (a room) under another existing area (a zone), or make it a root
     *  with `parent: null`. Show the preview to the user and wait for their yes before
     *  confirming. Names resolve against existing areas only, a cycle is refused. */
    placeAreaUnder: method(PlaceAreaInputSchema, AreaSchema, {
      kind: 'mutation',
      auth: 'admin',
      mcp: {
        tool: 'configure_place_area',
        effect: 'write',
        toolset: 'configure',
        preview: { method: 'previewPlaceArea' },
      },
    }),

    /** Create the area named `name` under `parentId` (`null` = a root), or return the one
     *  that already has that name under that parent (trimmed, case-insensitive). A name is
     *  unique across ALL areas: the name used under another parent is refused
     *  (`area-name-taken`); an unknown `parentId` is refused (`area-not-found`). */
    ensureArea: method(
      z.object({
        name: RoomNameSchema,
        parentId: z.string().min(1).nullable(),
        icon: IconKeySchema.optional(),
        description: z.string().optional(),
        colour: TagColorIdSchema.optional(),
      }),
      AreaSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /** ONE write to ONE record: rename, restyle, describe, move under another parent. A field
     *  left out is kept, `null` clears an optional one. Refused by name: `area-not-found`,
     *  `area-name-taken` (the folded name is used by any other area), `area-cycle` (the new
     *  parent is the area itself or one of its descendants). */
    updateArea: method(z.object({ id: z.string().min(1), patch: AreaPatchSchema }), AreaSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Delete an area. Its child areas and its devices move to its parent (a root: the
     *  children become roots, the devices unassigned). Idempotent; nothing is lost. */
    deleteArea: method(
      z.object({ id: z.string().min(1) }),
      z.object({ movedAreas: z.number(), movedDevices: z.number() }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Assign a device to an area (`null` unassigns). Cascades to every descendant device,
     *  as `setLocation` does. An unknown area is refused (`area-not-found`). */
    setDeviceArea: method(
      z.object({ deviceId: z.number(), areaId: z.string().min(1).nullable() }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Operator-curated location registry. Returns the union of:
     *  (1) labels persisted in the registry via `addLocation`, and
     *  (2) labels currently in use on at least one device's
     *      `meta.location` field.
     *  Sorted case-insensitively + deduped + trimmed of empty strings.
     *  Drives the autocomplete in the Device Info location editor. */
    listLocations: method(z.void(), z.array(z.string())),

    /** Add a label to the curated location registry. No-op when the
     *  label (case-insensitive, trimmed) is already present. Empty
     *  / whitespace-only inputs throw. */
    addLocation: method(z.object({ name: z.string() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Remove a label from the curated registry. Devices that still
     *  reference this label keep their `meta.location` value — the
     *  registry is purely a suggestion list. To purge from devices,
     *  iterate them and call `setLocation(deviceId, null)`
     *  separately (or pass `cascade: true` to do it in one shot).
     *
     *  The room's ICON goes with it, always — a key left behind survives in a
     *  map nobody lists, and a room later re-created under the same name would
     *  silently inherit an icon the operator never chose for it. */
    removeLocation: method(
      z.object({ name: z.string(), cascade: z.boolean().optional() }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Rename a room: replace the label in the registry IN PLACE and move
     *  every device that carried it, as ONE server operation.
     *
     *  The admin UI used to do this as `addLocation(to)` → N ×
     *  `setLocation(device, to)` → `removeLocation(from)` from the browser.
     *  Nothing bound those three together, so a closed tab left the fleet
     *  split across two rooms — one of which the operator believed was gone.
     *
     *  `from` is matched the way the registry matches everywhere else
     *  (trimmed, case-insensitive) and need NOT be registered: the registry is
     *  a suggestion list, and the devices that most need a rename are exactly
     *  the ones carrying a label nobody registered. `to` renames onto an
     *  existing room by MERGING into it, leaving no duplicate label. An empty
     *  `to` throws before anything is written.
     *
     *  The room's ICON travels with the rename, including when `from` was
     *  never registered — otherwise it orphans on a key no location carries
     *  any more. A merge keeps the TARGET's icon when it has one: renaming
     *  "Sala" into "Hall" moves devices into Hall, it does not restyle
     *  it. */
    renameLocation: method(
      z.object({ from: z.string(), to: z.string() }),
      z.object({ moved: z.number() }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Every location that carries an ICON, as `(locationKey, icon)` pairs.
     *
     *  ADDITIVE, deliberately: `listLocations` keeps returning `string[]` —
     *  every consumer of it (the Device Info autocomplete, the HA adoption
     *  import, the recorder) reads a list of labels and none of them wants a
     *  shape change. A surface that wants icons asks for them and joins.
     *
     *  Only assignments that EXIST are returned — a location with no icon is
     *  absent, not `map-pin`. The fallback belongs to the renderer
     *  (`resolveIconKey(value, LOCATION_ICON_FALLBACK)`), not to the store, so "the operator chose the
     *  pin" and "the operator chose nothing" stay distinguishable.
     *
     *  The join key is `locationIconKey(label)` (trimmed, lower-cased) — the
     *  same equality the registry uses everywhere. Never the operator's
     *  casing: a case-only rename is a real edit here, and a map keyed on the
     *  displayed spelling would orphan its entry on exactly that edit. */
    listLocationIcons: method(z.void(), z.array(LocationIconAssignmentSchema), {
      role: 'baseline',
    }),

    /** Set (or clear) the icon of a location label. `icon: null` removes the
     *  assignment. The label need NOT be registered — the registry is a
     *  suggestion list and devices carry labels nobody registered — but an
     *  empty / whitespace-only label throws. Idempotent.
     *
     *  The icon is a key of the one icon catalog (`IconKeySchema`, D854): any
     *  icon both the admin UI and the viewer can draw. See
     *  `device/location-icon.ts` for what a surface that cannot draw a stored
     *  value must do (fall back to `map-pin`, never a hole). */
    setLocationIcon: method(
      z.object({ location: z.string(), icon: IconKeySchema.nullable() }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Every location that carries a DESCRIPTION — what the place LOOKS like,
     *  in plain words, given to the vision model alongside the pictures so it
     *  knows what it is looking at. A driveway of cobbles between a brick wall
     *  and three parking spaces reads very differently from a back garden.
     *
     *  Same additive shape and same join key as `listLocationIcons`, and that
     *  is the point of it being here at all: this lived in the post-analysis
     *  addon's own settings, keyed by a hand-typed label matched exactly and
     *  case-sensitively, while the icon hung off the location itself. A rename
     *  carried the icon and silently orphaned the description. One location,
     *  one authority, one key.
     *
     *  Absent means nobody wrote one — the digest then tells the model only the
     *  location NAME, exactly as it did before descriptions existed. */
    listLocationDescriptions: method(z.void(), z.array(LocationDescriptionAssignmentSchema)),

    /** Set (or clear) a location's description. `description: null`, or a
     *  blank string, removes it — an empty description and no description are
     *  the same thing to every reader, and storing the first would send an
     *  empty line to the model.
     *
     *  Like `setLocationIcon`, the label need NOT be registered, and an
     *  empty / whitespace-only LABEL throws. */
    setLocationDescription: method(
      z.object({
        location: z.string(),
        description: z.string().max(LOCATION_DESCRIPTION_MAX).nullable(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Every SITE ZONE — a named part of the property that groups locations
     *  ("Night zone" holds the bedrooms). One call answers the whole picture:
     *  key, the label as typed, the icon, and the locations inside.
     *
     *  Together, because a surface that asked for membership separately could
     *  draw a zone whose rooms it has not fetched — and the strip that renders
     *  these puts zones BEFORE locations, so a half-known zone is the first
     *  thing an operator sees.
     *
     *  Nothing here touches a device: a camera's zone is derived from its
     *  location, never stored on the row. Grouping rooms must not rewrite the
     *  fleet. */
    listSiteZones: method(z.void(), z.array(SiteZoneSchema), {
      role: 'baseline',
    }),

    /** Create a zone, or set the icon of one that exists. `icon: null` clears
     *  the icon and KEEPS the zone — a zone with no icon is a normal zone, and
     *  conflating "no icon" with "no zone" would delete membership on a
     *  mis-click.
     *
     *  Idempotent, and the label is stored as typed: the key is folded, so
     *  re-running this with different casing re-labels rather than duplicating. */
    setSiteZone: method(
      z.object({ name: z.string(), icon: IconKeySchema.nullable().optional() }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Delete a zone. Its LOCATIONS survive — they simply stop belonging to
     *  anything. Deleting a grouping must never delete what was grouped. */
    removeSiteZone: method(z.object({ name: z.string() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Rename a zone, carrying its icon AND its membership.
     *
     *  It exists so that renaming is not delete-then-recreate, which would drop
     *  both — the exact orphaning that lost a location's description when the
     *  two hung off different keys. Renaming onto an existing zone MERGES into
     *  it and the target keeps its own icon. */
    renameSiteZone: method(z.object({ from: z.string(), to: z.string() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Put a location in a zone, or take it out with `zone: null`.
     *
     *  At most one zone per location, by construction: this writes one key, so
     *  there is no state in which a room is in two places at once. The zone
     *  need not exist yet — it is created empty-labelled from this call, the
     *  same way `setLocationIcon` does not require a registered location. */
    setLocationZone: method(
      z.object({ location: z.string(), zone: z.string().nullable() }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Soft-disable / re-enable the device. Drivers consult
     *  `BaseDevice.disabled` to gate lifecycle hooks. */
    setDisabled: method(z.object({ deviceId: z.number(), disabled: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** List persisted devices for an addon (DB, for restore). */
    listPersistedByAddon: method(z.object({ addonId: z.string() }), z.array(SavedDeviceRowSchema)),

    // ── Query — live registry ─────────────────────────────────────────────────

    /**
     * List all devices (live registry), optionally filtered by addonId.
     *
     * **Ask for `projection: 'slim'` unless you need `config`.** A full listing
     * of 293 devices measured 271 KB, of which `config` was 113 KB and
     * `metadata` 22 KB — half the payload — and the viewer's camera list, the
     * largest consumer, reads 1.8 KB of it. Worse, the persisted branch reads
     * each device's settings row one at a time, so `config` costs a
     * per-device round-trip as well as its bytes.
     */
    listAll: method(
      z.object({
        addonId: z.string().optional(),
        /**
         * `slim` omits `config` (returned `{}`), `metadata` (null) and the
         * `sourceInfo` derived from config — and skips the per-device settings
         * read that produces them. Everything identifying a device (id, name,
         * type, online, features, isCamera, parent/link ids) is unchanged.
         * Do not use it for dispatch routing, which needs `sourceInfo`.
         */
        projection: z.enum(['full', 'slim']).optional(),
        /** Return only camera devices. Filtering server-side instead of
         *  shipping 293 rows to find 12. */
        isCamera: z.boolean().optional(),
        /**
         * Return only these device ids. For the caller that already KNOWS the
         * handful it wants and needs a field the id-bearing answer does not
         * carry — the viewer's linked-devices panel joins `type` and `online`
         * onto ~8 linked ids and, unfiltered, dragged the fleet across to do
         * it: 433 KB slim / 958 KB full for 967 devices, on a query that
         * refetches on the reconcile interval, on a phone.
         *
         * Safe to send at a hub that predates it: Zod STRIPS unknown input
         * keys rather than rejecting them (verified against the live hub
         * 2026-08-25 — 967 rows came back), so an old hub answers exactly what
         * it answers today and the caller filters as it already does.
         */
        deviceIds: z.array(z.number()).optional(),
      }),
      z.array(DeviceInfoSchema),
      // Projected to the caller's devices (DEVICE_ENUMERATION_METHODS).
      { role: 'baseline' },
    ),

    /**
     * Find devices and their values, for a picker: filter by text, capability and location /
     * integration / type, with a count per filter value, pages by cursor, the live reading of each
     * matching value, suggestions by the location of the context device, and `ids` to look up
     * values already picked. A token limited to some devices is refused rather than shown every
     * device.
     *
     * See `device-search.ts`. Not in `DEVICE_ENUMERATION_METHODS`, hence the refusal of a device-scoped token.
     */
    search: method(DeviceSearchInputSchema, DeviceSearchResultSchema, {
      role: 'baseline',
    }),

    /**
     * One device, and why it is or is not doing its job: online state, provider addon and node,
     * the capabilities it is bound to (cut at 40, the cut is counted), how old its runtime state
     * is and, for a camera, its pipeline (nodes, detection phase, broker profiles), recording
     * state, the functions an operator switched off (named as off, never as faults) and its
     * latest object events. A device that is not found is `found: false`; a part that could not be
     * read is `null` with its reason in `unavailable`, and a camera stage the status could not
     * read is in `unknownStages`, never healthy or absent. Per device, through its own bindings.
     */
    getDeviceReport: method(DeviceReportInputSchema, DeviceReportResultSchema, {
      auth: 'admin',
      mcp: { tool: 'ops_device', effect: 'read', toolset: 'ops' },
    }),

    /** Get a single device by numeric deviceId. */
    getDevice: method(z.object({ deviceId: z.number() }), DeviceInfoSchema.nullable()),

    /** List children of a parent device (by parent numeric id). */
    getChildren: method(z.object({ parentDeviceId: z.number() }), z.array(DeviceInfoSchema), {
      role: 'baseline',
    }),

    /**
     * `getChildren` for a NAMED SET of parents, in one call.
     *
     * The accessory reconcile in `device-cap-proxy.ts` asks this question once
     * per registered device — every `BaseDevice` inherits a
     * `getAccessoryChildren()` that returns `[]`, so even a leaf accessory
     * pays a round-trip to learn it has nothing to prune. Measured on the live
     * hub 2026-08-27 over a 120-second boot window, fleet of 1 017 devices:
     * `DeviceRowStore.list < DeviceRowStore.listByParent < getChildren` at
     * **1 024 calls** returning **919 rows in total** — 1 024 RPCs and 1 024
     * indexed scans to move less than one row each. `listByParentMany`
     * collapses the scans; this collapses the RPCs.
     *
     * Keyed by parent id as a STRING — a JSON object cannot key by number
     * (same reason as `getDeviceStatusAggregateBatch`). The per-parent value
     * is exactly what `getChildren` returns for that parent.
     *
     * A parent with no children — or one the fleet does not know — is ABSENT
     * from the record, never an invented empty row: the same contract as
     * `DeviceRowStore.getMany`/`listByParentMany`. An EMPTY `parentDeviceIds`
     * reads nothing at all rather than degrading to "every device".
     *
     * `parentDeviceIds` is capped at {@link DEVICE_CHILDREN_BATCH_MAX} — see
     * that constant for why. A caller with more parents than that sends more
     * than one call; it never sends one pathological one.
     *
     * Version skew: this is a NEW method, not a new field on `getChildren`, so
     * a hub that predates it answers NOT_FOUND rather than silently stripping
     * an unknown input key and answering a DIFFERENT question. The kernel-side
     * loader degrades to per-parent `getChildren` on that error — see
     * `children-batch-loader.ts`.
     */
    getChildrenBatch: method(
      z.object({
        parentDeviceIds: z.array(z.number()).max(DEVICE_CHILDREN_BATCH_MAX),
      }),
      z.record(z.string(), z.array(DeviceInfoSchema)),
    ),

    // ── Linked devices (camera ↔ companion-device association) ───────────────

    /**
     * Resolve the devices LINKED to a camera — the single policy authority both consumers call
     * (viewer devices panel + pipeline-analytics event kinds/ingest). Device-tree children are
     * ALWAYS included, plus the operator's persisted pick list (`mode` is always `manual`:
     * same-location devices are suggested by the picker, never linked on their own). Excludes the
     * camera itself; deduped. The list is written by the `linked-devices` extension slot over
     * `_linkedDeviceIds` (see the module docblock).
     *
     * See D356.
     */
    getLinkedDevices: method(
      z.object({ deviceId: z.number() }),
      z.object({
        mode: LinkedDevicesModeSchema,
        devices: z.array(LinkedDeviceSchema),
      }),
      {
        role: 'baseline',
        mcp: { tool: 'configure_get_camera_links', effect: 'read', toolset: 'configure' },
      },
    ),

    /** Dry run of `linkDevices`: the camera, the devices that would be linked and unlinked by
     *  name, and the ids already linked or not linked. A container, the camera itself, an unknown
     *  device or a diagnostic-only one is refused; a container's linkable children are listed in
     *  the refusal so the user can pick them. */
    previewLinkDevices: method(LinkDevicesInputSchema, LinkDevicesPreviewSchema, {
      auth: 'admin',
    }),

    /** Link devices to ONE camera, or unlink some, by explicit id (at most `LINK_PICK_LIMIT`
     *  each way). Show the preview to the user and wait for their yes before confirming. Only
     *  the ids named are linked; same-location devices are suggestions the user picks from,
     *  never linked on their own. Writes the same linked-devices list the camera's page edits. */
    linkDevices: method(LinkDevicesInputSchema, LinkDevicesResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      mcp: {
        tool: 'configure_link_devices',
        effect: 'write',
        toolset: 'configure',
        preview: { method: 'previewLinkDevices' },
      },
    }),

    /**
     * `getLinkedDevices` for MANY cameras, in one call.
     *
     * Not a convenience wrapper — a cost fix. Resolving one camera's linked set
     * needs the whole fleet as candidates (children ∪ same-location), so the
     * single-device path runs a full `listAll` per call. Asked per camera that
     * is N full-fleet sweeps of device-manager's event loop, and they do not
     * overlap: measured on the live hub 2026-08-25, 30 concurrent
     * `getLinkedDevices` took 4110 ms wall (median 4060 ms each) to return
     * 7260 bytes in total. The batch takes ONE sweep and one settings read per
     * camera.
     *
     * A device id that resolves to nothing still gets a row (`devices: []`) —
     * a caller that asked for thirty and got twenty-eight cannot tell which two
     * are missing, or that any are.
     */
    getLinkedDevicesBatch: method(
      z.object({ deviceIds: z.array(z.number()) }),
      z.array(LinkedDevicesForDeviceSchema),
      { role: 'baseline' },
    ),

    // ── Runtime — live device operations ─────────────────────────────────────

    /** Get stream sources for a camera device. */
    getStreamSources: method(z.object({ deviceId: z.number() }), z.array(StreamSourceEntrySchema)),

    /** Get config entries (key + value + description) for a device. */
    getConfigSchema: method(z.object({ deviceId: z.number() }), z.array(ConfigEntrySchema)),

    /** Get the ConfigUISchema for a device's settings (for admin UI rendering). */
    getSettingsSchema: method(z.object({ deviceId: z.number() }), ConfigUISchemaOutput),

    // ── Mutations — config changes, enable/disable, remove ────────────────────

    /** Update device config values (partial merge). */
    updateConfig: method(
      z.object({
        deviceId: z.number(),
        values: z.record(z.string(), z.unknown()),
      }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Enable a device (writes enabled=true to device config). */
    enable: method(z.object({ deviceId: z.number() }), z.object({ success: z.literal(true) }), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Disable a device (writes enabled=false to device config). */
    disable: method(z.object({ deviceId: z.number() }), z.object({ success: z.literal(true) }), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Remove a device and all children: calls device.removeDevice() then removes from registry + DB. */
    remove: method(z.object({ deviceId: z.number() }), z.object({ success: z.literal(true) }), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /**
     * The tombstones of devices deleted at or after `sinceMs`. The reconcile feed of every
     * `device-removal-hook` implementer: an addon that was down when a device was deleted asks here
     * at start and periodically. A tombstone exists only for a DELETE — never for a device that is
     * merely unregistered, offline or whose provider is restarting. Tombstones older than
     * `DEVICE_TOMBSTONE_RETENTION_MS` are gone.
     *
     * See D865.
     */
    listDeletedSince: method(
      z.object({ sinceMs: z.number() }),
      z.array(DeviceTombstoneSchema).readonly(),
      { auth: 'admin' },
    ),

    /**
     * Admin-triggered clean-up of data that belongs to devices deleted BEFORE tombstones existed.
     * Asks every `device-removal-hook` implementer which device ids it holds data for, keeps those
     * absent from the device list — confirmed by TWO reads of the list, skipped if either fails —
     * and with `confirm: false` only reports the counts per store. `confirm: true` deletes. Never
     * runs on its own.
     *
     * See D865.
     */
    cleanupDeletedDevicesData: method(
      z.object({ confirm: z.boolean() }),
      CleanupDeletedDevicesResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * What refers to a device, before it is deleted: every `device-removal-hook`
     * implementer is asked concurrently (bounded by a timeout) and each reports
     * its references with what its own removal would do to them. A provider that
     * throws or times out is `failed`, one without the method `not-implemented` —
     * never absent, never an empty list. Reads only.
     */
    getDeviceUse: method(z.object({ deviceId: z.number().int().positive() }), DeviceUseSchema, {
      auth: 'admin',
    }),

    /**
     * Move everything that refers to `fromDeviceId` onto `toDeviceId` before
     * the first is removed: every `device-removal-hook` implementer is asked
     * through its own `repointDeviceReferences` (concurrently, bounded by a
     * timeout), and device-manager re-points its own stores (the cameras'
     * linked-device lists, the parent's primary child). `dryRun` reports only.
     * A provider that throws or times out is `failed`, one without the method
     * `not-implemented` — never an empty list standing in for an unknown one.
     */
    repointDeviceReferences: method(
      z.object({
        fromDeviceId: z.number().int().positive(),
        toDeviceId: z.number().int().positive(),
        dryRun: z.boolean(),
      }),
      DeviceRepointReportSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Cascade-delete every top-level device whose `integrationId` matches.
     *  Children cascade automatically via the per-parent remove path.
     *  Idempotent: a device whose `integrationId` was never set never matches.
     *  Returns the count of top-level parents actually removed, and the ones that could not be:
     *  one that fails never stops the others. */
    removeByIntegration: method(
      z.object({ integrationId: z.string() }),
      z.object({
        removed: z.number(),
        failed: z.array(z.object({ deviceId: z.number(), name: z.string(), error: z.string() })),
      }),
      { kind: 'mutation', auth: 'admin' },
    ),

    // ── Stream profile map ────────────────────────────────────────────────────

    /** Get quality→streamId mapping for a camera. Derived from profileHint if not explicitly set. */
    getStreamProfileMap: method(
      z.object({ deviceId: z.number() }),
      z.record(z.string(), z.string().nullable()),
    ),

    /** Persist quality→streamId mapping in device config under reserved key _profileMap. */
    setStreamProfileMap: method(
      z.object({
        deviceId: z.number(),
        profileMap: z.record(z.string(), z.string().nullable()),
      }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Run ffprobe on each stream source URL and return metadata. No-op if stream probe unavailable. */
    probeStreams: method(z.object({ deviceId: z.number() }), z.array(StreamProbeResultSchema), {
      kind: 'mutation',
      auth: 'admin',
    }),

    // ── Bindings — per-device capability provider map ────────────────────────

    /**
     * Return the per-capability binding map for a device. Each entry lists the
     * currently-active provider (native or wrapper) + the underlying native
     * addon id, so consumers can decide routing without re-running discovery.
     */
    getBindings: method(z.object({ deviceId: z.number() }), DeviceBindingsForDeviceSchema, {
      role: 'baseline',
    }),

    /**
     * `getBindings` for a NAMED set of devices, in one call.
     *
     * Between `getBindings` (one device) and `getAllBindings` (all 988) there
     * was nothing, so a caller that needs seventy-five either pays
     * seventy-five round-trips or drags the whole fleet across. Measured on
     * the live hub 2026-08-25: 75 concurrent `getBindings` = 1211 ms / 118 KB,
     * `getAllBindings({})` = 511 ms / 679 KB. Neither is the right answer to
     * "these seventy-five".
     *
     * Same resolver, same routing rules, same per-device shape as
     * `getBindings`; ids are deduped and a device with no bindings answers
     * `entries: []` rather than dropping out.
     */
    getBindingsBatch: method(
      z.object({ deviceIds: z.array(z.number()) }),
      z.array(DeviceBindingsForDeviceSchema),
    ),

    /**
     * Return the binding map for every device known to the hub. Used by
     * `SystemManager` warm-boot: a single round-trip resolves the
     * routing for the entire fleet so subsequent `sm.getDeviceById(id)`
     * calls are sync. Bindings change rarely (only on wrapper toggle or
     * device add/remove) — clients invalidate via the
     * `capability.binding-changed` event.
     *
     * "A single round-trip" describes the CLIENT's side and used not to
     * describe the server's: until 2026-08-30 the resolver read the persisted
     * wrapper activations once per device, so answering this cost one
     * settings-door RPC per device — 1 020 on the live 1 019-device hub, and
     * it did not return in 240 s against `SystemMirror.init`'s 15 s budget.
     * The server side is now two reads for the whole fleet. Anything PERIODIC
     * still belongs on `getBindings` / `getBindingsBatch` (D12); this remains
     * a warm seed.
     */
    getAllBindings: method(z.object({}), z.array(DeviceBindingsForDeviceSchema)),

    /**
     * The ids of every device bound to AT LEAST ONE of `capNames` — ids only, ascending.
     *
     * See D636.
     *
     * The targeted form of "which devices are openings / carry a battery":
     * before it, the alarm's household scan and the battery section's picker
     * read the whole fleet (~433 KB slim) and then `getBindingsBatch` over
     * ~900 ids in five calls. Same resolver as `getBindings` (so a WRAPPED
     * binding counts exactly as the routing does), walked server-side like
     * `getAllBindings`; only the matching ids cross the wire. Names are the
     * caller's to resolve with the targeted `listAll({ deviceIds })`.
     *
     * Tier: `protected`, like its siblings `getBindings` / `getBindingsBatch` /
     * `getAllBindings` — which devices carry a cap is routing metadata every
     * signed-in client already reads, and it reveals nothing those do not.
     */
    listDeviceIdsByCaps: method(
      z.object({ capNames: z.array(z.string().min(1)).min(1).max(16) }),
      z.array(z.number()),
      { role: 'baseline' },
    ),

    /**
     * Activate (or deactivate) a wrapper addon for a (device, cap) pair — the per-camera function
     * switch's ONE authority.
     *
     * See D62.
     *
     * SINGLETON capabilities only. Persists the binding via ctx.settings;
     * `active: false` clears the wrapper (falling back to native if one is
     * registered) by persisting the explicit `{ wrapperAddonId: null }` marker,
     * which is what stops `getBindings` re-binding a `defaultActive` wrapper.
     *
     * **A COLLECTION capability is REFUSED by name.** It briefly took a
     * `sourceId` and wrote a per-device DENY set, so one of an addon's several
     * sources could be switched off without switching off the rest (D556, then
     * D555's re-key by source). The operator removed the whole idea the same
     * day: *"tutti i providers funzionano sempre, non serve
     * disattivarli/attivarli … loro vivono lì"* [all the providers always work, there is no need to deactivate/activate them … they live there] (D557 amended, third). A
     * collection cap's providers are a DERIVED set — every addon that provides
     * the cap for this device type, computed on every read and persisted
     * nowhere — so there is nothing here to activate, and a verb that accepted
     * the call could only write a field the enumeration does not read. That is
     * the D62 shape, and this repo has shipped it four times.
     */
    setWrapperActive: method(
      z.object({
        deviceId: z.number(),
        capName: z.string(),
        wrapperAddonId: z.string(),
        active: z.boolean(),
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * The STORED wrapper activation for one `(device, capName)` pair, three-way
     * (`value` / `missing` / `failed`, see {@link WrapperActivationReadSchema}).
     *
     * The narrow read of the durable authority behind `getBindings`: a
     * consumer that must know what the operator PERSISTED (before it drops
     * work on the strength of an unbind) asks this instead of pulling device-manager's
     * whole addon store through `addonSettingsRaw.getGlobal` — which answered
     * `{}` on every isolated-engine hub and so never worked (D675). It reads
     * ONE row (the activation map, ~1.6 KB), never the ~625 KB store.
     */
    getWrapperActivation: method(
      z.object({ deviceId: z.number(), capName: z.string().min(1) }),
      WrapperActivationReadSchema,
    ),

    /**
     * Return the addon ids that declared a wrapper provider for `capName`.
     * Backs the device-bindings UI's wrapper-picker dropdown. Entries are
     * sourced from `CapabilityRegistry.wrapperProviders`, populated when
     * the cap definition declares `kind: 'wrapper'`.
     */
    listWrappersForCap: method(z.object({ capName: z.string() }), z.array(z.string())),

    /**
     * Return every device-scoped capability name that applies to a
     * deviceType (scope:'device' + deviceTypes includes the given type),
     * paired with the wrappers that can provide it. Backs the device
     * bindings UI so it can show rows for bindable caps even when no
     * native is registered yet — the user can still activate a wrapper
     * to light the cap up (e.g. snapshot via ffmpeg fallback for a camera
     * without `snapshotUrl`).
     */
    listBindableCapsForDeviceType: method(
      z.object({ deviceType: z.string() }),
      z.array(
        z.object({
          capName: z.string(),
          wrappers: z.array(z.string()),
        }),
      ),
    ),

    // ── Device-details aggregators ───────────────────────────────────────────
    //
    // Single entry point the admin UI calls to render the device-details page.
    // The hub enumerates every provider of `device-settings-contributor` (a
    // `collection` cap) plus its own base section and returns a single
    // `ConfigUISchemaWithValues` with merged tabs/sections.
    //
    // Two endpoints, two cadences:
    //   - `getDeviceSettingsAggregate` — editable fields + static readonly.
    //     Cached on the UI side, invalidated on successful `updateDeviceField`.
    //   - `getDeviceLiveInfoAggregate`  — readonly, dynamic. UI polls at a
    //     short interval (~2-3 s). Fields carry `source: 'live'` so the
    //     renderer knows which query owns the value.
    //
    // Save flow goes through `updateDeviceField` — the aggregator routes the
    // write to `addon-settings.updateDeviceSettings` for the declared
    // `writerAddonId` (or to its own device config store when `writerAddonId`
    // equals the device-manager addon id).

    /** The combined settings form of a device, gathered from every capability that contributes to it. */
    getDeviceSettingsAggregate: method(
      z.object({ deviceId: z.number() }),
      SettingsSchemaWithValuesSchema.nullable(),
    ),
    /** The combined live readouts of a device, gathered from every capability that contributes to it. */
    getDeviceLiveInfoAggregate: method(
      z.object({ deviceId: z.number() }),
      SettingsSchemaWithValuesSchema.nullable(),
      { role: 'baseline' },
    ),
    /**
     * Unified entry point — returns both settings + live in a single call
     * so the admin UI pulls the whole device-details panel with one round-
     * trip instead of firing two parallel queries. The `live` field is the
     * polled portion; the UI re-fetches the whole aggregate at the live
     * cadence and uses the `settings` slice verbatim until the user
     * writes through `updateDeviceFieldsBatch`.
     */
    getDeviceAggregate: method(
      z.object({ deviceId: z.number() }),
      z.object({
        settings: SettingsSchemaWithValuesSchema.nullable(),
        live: SettingsSchemaWithValuesSchema.nullable(),
      }),
    ),
    /** Run a named action on a device with the given input. */
    runDeviceAction: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        action: z.string().min(1),
        input: z.unknown(),
      }),
      z.unknown(),
      { kind: 'mutation' },
    ),
    /** Write one device field through the capability that owns it. */
    updateDeviceField: method(
      z.object({
        deviceId: z.number(),
        writerCapName: z.string(),
        writerAddonId: z.string(),
        key: z.string(),
        value: z.unknown(),
      }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Batched counterpart of `updateDeviceField` — the admin UI groups
     * per-provider changes so a single round-trip triggers at most one
     * `applyDeviceSettingsPatch` per `(capName, addonId)` tuple. Per-patch
     * failures are reported in `failures[]` without aborting the others;
     * consumers inspect the list and surface targeted errors.
     */
    updateDeviceFieldsBatch: method(
      z.object({
        deviceId: z.number(),
        changes: z.array(
          z.object({
            writerCapName: z.string(),
            writerAddonId: z.string(),
            key: z.string(),
            value: z.unknown(),
          }),
        ),
      }),
      z.object({
        success: z.literal(true),
        failures: z.array(
          z.object({
            writerCapName: z.string(),
            writerAddonId: z.string(),
            error: z.string(),
          }),
        ),
      }),
      { kind: 'mutation', auth: 'admin' },
    ),
    // ── Device-provider operations (routed via CapabilityRegistry) ────────────
    //
    // These methods proxy to the `device-provider` capability collection,
    // routing by addonId. Moving them here from the compat router
    // (`device-ops.router.ts`) allows addon ctx.api callers to reach them
    // through the standard Moleculer-registered cap surface.

    /** Trigger device discovery on a device-provider addon. */
    discoverDevices: method(z.object({ addonId: z.string() }), z.array(DiscoveryCandidateSchema), {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** Adopt a discovered device via the device-provider capability. */
    adoptDevice: method(
      z.object({
        addonId: z.string(),
        candidate: DiscoveryCandidateSchema,
        /** The integration to add the device to. Omitted: the hub decides (the addon's default
         *  integration, created when it has none). See D1256. */
        integrationId: z.string().optional(),
      }),
      OwnedDeviceSummarySchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Get the creation form schema (ConfigUISchema) for a device type from a provider.
     * Returns null when the provider does not support manual creation.
     */
    getCreationSchema: method(
      z.object({
        addonId: z.string(),
        type: z.enum(DeviceType),
        /** The integration the form is for; a provider whose integrations differ (a hub
         *  integration takes no manual add) answers per integration. Absent = the addon's own. */
        integrationId: z.string().optional(),
      }),
      z.unknown().nullable(),
    ),

    /** Create a new device via the device-provider capability. */
    createDevice: method(
      z.object({
        addonId: z.string(),
        type: z.enum(DeviceType),
        config: z.record(z.string(), z.unknown()),
        /** The integration to add the device to. Omitted: the hub decides (the addon's default
         *  integration, created when it has none). See D1256. */
        integrationId: z.string().optional(),
      }),
      OwnedDeviceSummarySchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Test a single form field value during device creation (no device
     * exists yet). `formValues` carries the live snapshot of every
     * field in the form so probes that depend on multiple fields (e.g.
     * Reolink autodetect needs host + credentials + UID together) can
     * run without a separate round-trip per field. Optional for
     * backwards compatibility.
     */
    testCreationField: method(
      z.object({
        addonId: z.string(),
        type: z.enum(DeviceType),
        key: z.string(),
        value: z.unknown(),
        formValues: z.record(z.string(), z.unknown()).optional(),
      }),
      FieldProbeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    // ── Device-adoption operations (routed via CapabilityRegistry) ────────────
    //
    // These methods proxy to the `device-adoption` capability for an
    // integration-style addon (Home Assistant, …), routing by addonId —
    // the same hub-side proxy pattern as `discoverDevices`/`adoptDevice`
    // above. The admin UI's generic adopt modal calls them through this
    // singleton so it never needs a direct handle on the addon's
    // `device-adoption` provider.

    // getCandidate is not proxied — the adopt modal expands rows from
    // listCandidates' nested `children`, so a single-candidate fetch is
    // never needed at this layer.

    /** List candidate filter chips for an integration via its device-adoption
     *  provider — addonId-routed via the collection pin. */
    adoptionListCandidateFilters: method(
      z.object({ addonId: z.string(), integrationId: z.string() }),
      z.object({ filters: z.array(AdoptionFilterSchema) }),
      { auth: 'admin' },
    ),

    /** List adoption candidates for an integration via its device-adoption provider. */
    adoptionListCandidates: method(
      AdoptionListCandidatesInputSchema.extend({ addonId: z.string() }),
      AdoptionListCandidatesOutputSchema,
      {
        auth: 'admin',
        mcp: {
          tool: 'configure_list_adoption_candidates',
          effect: 'read',
          toolset: 'configure',
          // The page size stays the default (50): an assistant pages, it never pulls thousands of rows.
          omit: ['pageSize'],
        },
      },
    ),

    /**
     * The admin UI's refresh: the integration looks again for devices it could offer, and an
     * instance whose adopt mode is `auto` then adopts what it found. Not an assistant tool: an
     * assistant refreshes through `adoptionRefreshCandidates`.
     *
     * See D1090.
     */
    adoptionRefresh: method(
      z.object({ addonId: z.string(), integrationId: z.string() }),
      AdoptionStatusSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * The assistant's refresh: the integration looks again for devices it could offer and nothing
     * is adopted. It REFUSES while auto-adopt is armed for that integration (stored mode, or the
     * default the integration declares), because the refresh would adopt every new device with no
     * preview; the refusal points at `configure_list_adoption_candidates`, which reads the list
     * without refreshing. A manual integration refreshes exactly as `adoptionRefresh` does. Show the
     * preview to the user and wait for their yes before confirming.
     */
    adoptionRefreshCandidates: method(
      z.object({ addonId: z.string(), integrationId: z.string() }),
      AdoptionStatusSchema,
      {
        kind: 'mutation',
        auth: 'admin',
        mcp: {
          tool: 'configure_refresh_adoption_candidates',
          effect: 'write',
          toolset: 'configure',
        },
      },
    ),

    /** Adopt one or more discovered candidates via the device-adoption provider. */
    adoptionAdopt: method(
      AdoptionAdoptInputSchema.extend({ addonId: z.string() }),
      AdoptionAdoptResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * What adopting THESE ids would do, in the user's words: each id with its name and type and
     * whether it is already adopted. An id the integration does not offer fails the call with an
     * error that names it. Reads the whole candidate list, so a source that fails to answer is an
     * error, never an empty answer.
     *
     * See planning#1455.
     */
    adoptionPreviewPicked: method(AdoptionPickInputSchema, AdoptionPickPreviewSchema, {
      auth: 'admin',
    }),

    /**
     * Adopt the devices the user picked by id, at most `ADOPTION_PICK_LIMIT` per call, never
     * "all". Show the preview to the user and wait for their yes before confirming. An id the
     * integration does not offer refuses the whole call; an id that is already adopted is
     * skipped and reported. Removing or releasing a device is not an assistant's.
     */
    adoptionAdoptPicked: method(AdoptionPickInputSchema, AdoptionPickResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      mcp: {
        tool: 'configure_adopt_devices',
        effect: 'write',
        toolset: 'configure',
        preview: { method: 'adoptionPreviewPicked' },
      },
    }),

    /** Release an adopted parent device via the device-adoption provider. */
    adoptionRelease: method(AdoptionReleaseInputSchema.extend({ addonId: z.string() }), z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),

    // ── Background adoption (the same adopt, without the 60s cliff) ───────────
    //
    // `adoptionAdopt` runs the whole array inside ONE UDS request, so the batch
    // shares one 60s deadline. Measured on the live hub: the kernel spends
    // ~450 ms per device it creates, and an accessory child costs what its
    // parent costs — so 25 candidates averaging 6 children, and equally a
    // SINGLE candidate with 217 children, both blow the deadline. The count
    // that overruns is the source system's fan-out, which the operator neither
    // chooses nor sees; that is why this is a job and not a smaller batch.
    //
    // `adoptionAdopt` is kept exactly as-is for the small case and for every
    // existing caller.

    /**
     * Start a background adoption and return its `jobId` immediately. The job
     * adopts ONE candidate per provider call, so no single request can exceed
     * the transport deadline, and it skips candidates that are already adopted
     * — which makes re-submitting a batch after a timeout safe and silent
     * rather than a wall of duplicate-stableId errors.
     */
    adoptionStartJob: method(
      AdoptionAdoptInputSchema.extend({ addonId: z.string() }),
      z.object({ jobId: z.string() }),
      // `required`: the signed-in admin (server-derived, spoof-proof) owns the job in the `jobs`
      // ledger; an in-process caller (autopilot) bypasses the router and carries none, so the
      // job belongs to `system`.
      { kind: 'mutation', auth: 'admin', caller: 'required' },
    ),

    /**
     * Adoption jobs for an integration, newest first. This is the answer to
     * "which of my 25 landed?" — `results` carries one entry per candidate,
     * every one of them in a named bucket.
     */
    adoptionListJobs: method(
      z.object({ addonId: z.string(), integrationId: z.string().optional() }),
      z.array(AdoptionJobSchema).readonly(),
      { auth: 'admin' },
    ),

    /** Cooperative cancel: the in-flight candidate finishes, the rest never start. */
    adoptionCancelJob: method(
      z.object({ jobId: z.string() }),
      z.object({ cancelled: z.boolean() }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * The adopt mode of an integration instance: the operator's stored choice, else the default its
     * provider declares, else `manual`. `stored` says which — a UI shows "default" until a person
     * has chosen. The declared default is learned from the instance's refresh answer, so after a
     * restart it reads `manual` until the first refresh.
     *
     * See D1090.
     */
    adoptionGetMode: method(
      z.object({ addonId: z.string(), integrationId: z.string() }),
      z.object({ adoptMode: AdoptModeSchema, stored: z.boolean() }),
      { auth: 'admin' },
    ),

    /** Store the adopt mode of an integration instance; applied after each refresh. */
    adoptionSetMode: method(
      z.object({
        addonId: z.string(),
        integrationId: z.string(),
        adoptMode: AdoptModeSchema,
      }),
      z.void(),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * What the device manager knows about the adopted candidates of an
     * integration: who adopted each, and whether the source still offers it.
     */
    adoptionListRecords: method(
      z.object({ addonId: z.string(), integrationId: z.string().optional() }),
      z.array(AdoptionRecordSchema).readonly(),
      { auth: 'admin' },
    ),

    /**
     * Re-sync a device with its source via the device-adoption provider of the
     * device's OWNING addon (resolved from `camDeviceId`). Unlike the singleton
     * `device-adoption.resync`, this routes to the correct integration so a
     * Dreame / Matter / … device never hits another integration's provider.
     */
    adoptionResync: method(AdoptionResyncInputSchema, AdoptionResyncResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /**
     * The forms one device can take (as which kind of device it is shown): those its integration
     * listed when the device was last registered plus the container form, the one in force, and the
     * operator's pick. `null` when the integration lists none. Answered from the stored list, so it
     * works while the integration is away.
     *
     * See planning#1459.
     */
    getDeviceForms: method(GetDeviceFormsInputSchema, DeviceFormsSchema.nullable(), {
      kind: 'query',
      auth: 'admin',
    }),

    /**
     * Change the form a device takes (one of those `getDeviceForms` lists). A form that folds a
     * child device into its parent is checked first with the same rules as an automatic fold; a
     * refusal stores nothing and is returned as the answer, not as an error. `dryRun` changes
     * nothing. A device that is folded goes back first: the child is created again and receives
     * what the fold took from it. Folding and going back need the `stamp` of a dry run, and are
     * refused when the state changed since.
     *
     * See planning#1459 and planning#1462.
     */
    setDeviceForm: method(SetDeviceFormInputSchema, SetDeviceFormResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    // ── Aggregated network discovery (scan the LAN across ALL providers) ───────
    // Thin coordinator over the EXISTING `device-provider.discoverDevices` surface
    // (the same one the wizard's per-provider DeviceDiscoveryStep + ONVIF use).
    // `discoverAllProviders` fans out across every provider that supportsDiscovery
    // so the admin-ui can show ONE combined "scan network → quick add" modal;
    // adoption of a picked candidate goes through the existing `adoptDevice`.

    /** Addons whose device-provider reports `supportsDiscovery` (for the modal). */
    discoveryProviders: method(
      z.object({}),
      z.object({
        providers: z.array(z.object({ addonId: z.string(), label: z.string() })).readonly(),
      }),
      { auth: 'admin' },
    ),

    /** Scan EVERY discovery-capable provider; returns candidates grouped by addon. */
    discoverAllProviders: method(
      /** `subnets`: extra CIDRs for THIS scan, on top of the hub's own and the saved list. */
      z.object({ subnets: z.array(z.string()).optional() }),
      z.object({
        groups: z
          .array(
            z.object({
              addonId: z.string(),
              label: z.string(),
              candidates: z.array(OfferedCandidateSchema).readonly(),
              error: z.string().nullable(),
            }),
          )
          .readonly(),
      }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Scan ONE provider with optional provider-specific params (subnet /
     *  broadcast addr) — the per-integration "Scan network" surface. */
    discoverProvider: method(
      z.object({
        addonId: z.string(),
        params: z.record(z.string(), z.unknown()).optional(),
        subnets: z.array(z.string()).optional(),
        /** Only what can be added to this integration: what another one found is left out. */
        integrationId: z.string().optional(),
      }),
      z.object({ candidates: z.array(OfferedCandidateSchema).readonly() }),
      { kind: 'mutation', auth: 'admin' },
    ),

    // ── Persistent discovery proposals (D994) ─────────────────────────────
    // The passive listener and the 30-minute sweep of `local-network` feed ONE
    // proposal stream. Adopting a proposal goes through `adoptDevice` (or the
    // integration setup form for a `setupIntegration` candidate), never a
    // parallel flow.

    /**
     * What was found and is not added yet, with where each would go. What the same addon already has,
     * an integration that is set up and what was dismissed are left out; what another addon already
     * added stays, with `addedAs`.
     */
    listDiscoveryProposals: method(
      z.object({
        /** Only what would go to this integration. */
        integrationId: z.string().optional(),
        /** True: the dismissed ones INSTEAD, to restore one. */
        dismissed: z.boolean().optional(),
      }),
      z.object({ proposals: z.array(OfferedProposalSchema).readonly() }),
      { auth: 'admin' },
    ),

    /** Hide a proposal; seeing the device again does not bring it back, `restoreDiscoveryProposal` does. */
    dismissDiscoveryProposal: method(
      z.object({ id: z.string() }),
      z.object({ dismissed: z.boolean() }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Offer a dismissed proposal again. `restored: false` = there is no such proposal. */
    restoreDiscoveryProposal: method(
      z.object({ id: z.string() }),
      z.object({ restored: z.boolean() }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Raw passive sightings from `local-network`; classified by the matching providers. */
    reportDiscoveryObservations: method(
      z.object({ observations: z.array(DiscoveryObservationSchema).max(512) }),
      z.object({ proposed: z.number().int() }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /** Run the providers' discovery once and record what it found as proposals. */
    runDiscoverySweep: method(
      z.object({}),
      z.object({ providers: z.number().int(), proposed: z.number().int() }),
      { kind: 'mutation', auth: 'admin', timeoutMs: 120_000 },
    ),

    // ── TVs on the network (planning#1541) ────────────────────────────────
    // The same proposals, limited to the providers whose discovery finds something to play a film
    // on. One search at a time, and it runs beside any other discovery.

    /**
     * Look for TVs now. Answers at once with the search as it stands; `getTvSearch` follows it.
     * While one runs, that one is answered and no second one starts.
     */
    startTvSearch: method(z.object({}), TvSearchSchema, { kind: 'mutation', auth: 'admin' }),

    /** The last search for TVs and the ones it found that are not devices yet. */
    getTvSearch: method(z.object({}), TvSearchSchema, { auth: 'admin' }),

    /**
     * Add a found TV. One that is a device already answers that device; through another add-on, only
     * when their identifiers prove it is the same TV.
     */
    addFoundTv: method(z.object({ id: z.string().min(1) }), AddFoundTvResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /** The device type a provider creates via manual add (Camera/Container/Hub),
     *  so the Add-Device dialog uses the right type instead of assuming Camera. */
    providerCreationType: method(
      z.object({
        addonId: z.string(),
        /** The integration the Add-Device dialog is open on; absent = the addon's own. */
        integrationId: z.string().optional(),
      }),
      z.object({ deviceType: z.enum(DeviceType).nullable() }),
      { auth: 'admin' },
    ),

    /** A provider's extra per-scan param form (ConfigUISchema) for the
     *  per-integration scan, or null when it takes none. */
    providerDiscoveryParamsSchema: method(z.object({ addonId: z.string() }), z.unknown(), {
      auth: 'admin',
    }),

    /**
     * Test a field value on an existing device (e.g. probe an RTSP URL).
     * Routes through the device-provider for the owning addon.
     */
    testField: method(
      z.object({
        deviceId: z.number(),
        key: z.string(),
        value: z.unknown(),
      }),
      FieldProbeResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Aggregate status snapshot across every cap registered for a
     * device. Returns a flat map `{ capName: status | null }` where
     * `status` is whatever `capDef.status.schema` validates to — or
     * `null` when no provider for that cap is registered on the
     * device, or the provider returned null, or the returned value
     * failed validation.
     *
     * `caps` is a positional tuple of cap names. The runtime only
     * returns entries for caps that are KNOWN to the system (validated
     * against `CAP_NAMES_WITH_STATUS` at call time); unknown names are
     * silently skipped. The client-side hook narrows the return type
     * using `CapStatusTypeMap` so the TS-inferred shape matches the
     * runtime shape.
     *
     * When `caps` is omitted, the server returns status for EVERY
     * registered cap on the device. Use this only for debug / overview
     * pages — it's O(N caps) per call.
     */
    getDeviceStatusAggregate: method(
      z.object({
        deviceId: z.number(),
        caps: z.array(z.string()).readonly().optional(),
      }),
      z.record(z.string(), z.unknown().nullable()),
    ),
    /**
     * The same aggregate, for a LIST of devices in one round-trip.
     *
     * The viewer's camera list is the caller this exists for. Each card asked
     * for its own badges — battery here, recording mode there — so a ten-camera
     * install issued N separate procedures per reconcile, each its own message
     * on the one WebSocket that also carries the WebRTC signalling (the client
     * has no `httpBatchLink`, so there is no transport-level batching to lean
     * on: collapsing has to happen at the procedure level, which is here).
     *
     * Keyed by device id as a STRING — a JSON object cannot key by number, and
     * pretending otherwise is how a record survives the wire only in tests.
     * The per-device value is exactly what `getDeviceStatusAggregate` returns,
     * so a caller can move between the two without reshaping anything.
     *
     * `caps` matters more here than in the single call: a client that needs two
     * caps should not pay for every status-carrying cap × every device.
     */
    getDeviceStatusAggregateBatch: method(
      z.object({
        deviceIds: z.array(z.number()).readonly(),
        caps: z.array(z.string()).readonly().optional(),
      }),
      z.record(z.string(), z.record(z.string(), z.unknown().nullable())),
      { role: 'baseline' },
    ),
  },
  vocabulary: {
    notOperatorFacing: 'the device registry itself — rename, move and remove are administration',
  },
} as const satisfies CapabilityDefinition

export type IDeviceManagerProvider = import('./capability-definition.js').InferProvider<
  typeof deviceManagerCapability
>
export type DeviceInfo = z.infer<typeof DeviceInfoSchema>
/** Input shape for `device-manager.applyInitialMeta` — the batched meta
 *  pre-seed the kernel's `spawnAccessoryChild` flow uses to collapse the
 *  per-child meta setters into one round-trip. Inferred from the cap method's
 *  Zod schema so the kernel caller and the addon impl share one source. */
export type DeviceManagerApplyInitialMetaInput = z.infer<
  (typeof deviceManagerCapability)['methods']['applyInitialMeta']['input']
>
