import { z } from 'zod'
import { DeviceType } from '../device/device-type.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * pickable-entities — the ONE read an admin picker uses to list what an operator may choose:
 * devices, actions and notification targets, typed (planning#1348).
 *
 * An action and a notification target stay what they are (D954, D968): list entries, not devices.
 * This cap is a READ BRIDGE over `deviceManager.listAll`, `actions.list` and the notification-output
 * instances; it stores nothing, and no id, rule, automation or export changes. A phone is shown ONCE:
 * its `dominevo-app-<deviceId>` target is folded into the device entry as `appTargetId` and dropped
 * from the notifiers (D1162).
 *
 * A source that could not be read is NAMED in `unreadable`, never an empty list that reads as "none"
 * (D315): the entries of the other sources are still returned.
 *
 * The `kind` names `device` / `action` / `notifier` match `ExportEntityRefSchema` (device-export), so
 * an exporter's selection needs no mapping.
 */

export const PickableKindSchema = z.enum(['device', 'action', 'notifier'])
export type PickableKind = z.infer<typeof PickableKindSchema>

/** A source of entries; one per kind. */
export const PickableSourceSchema = PickableKindSchema
export type PickableSource = z.infer<typeof PickableSourceSchema>

export const PickableDeviceSchema = z.object({
  kind: z.literal('device'),
  deviceId: z.number().int().nonnegative(),
  name: z.string(),
  type: z.enum(DeviceType),
  addonId: z.string(),
  /** The device's own location label, when set. */
  providerLabel: z.string().optional(),
  /** The area the device sits in, when it has one (a picker groups by it); absent = none. */
  areaId: z.string().optional(),
  /** Set when the device is a phone with a Dominevo app target: the target id to address a send. */
  appTargetId: z.string().optional(),
})

export const PickableActionSchema = z.object({
  kind: z.literal('action'),
  actionId: z.string().min(1),
  name: z.string(),
  source: z.enum(['internal', 'addon']),
  addonId: z.string().optional(),
  /** Cap and wait steps of an internal action; 0 for an addon-declared one (its steps are not held here). */
  stepCount: z.number().int().nonnegative(),
})

export const PickableNotifierSchema = z.object({
  kind: z.literal('notifier'),
  targetId: z.string().min(1),
  name: z.string(),
  targetKind: z.string(),
  addonId: z.string(),
  enabled: z.boolean(),
})

export const PickableEntitySchema = z.discriminatedUnion('kind', [
  PickableDeviceSchema,
  PickableActionSchema,
  PickableNotifierSchema,
])
export type PickableEntity = z.infer<typeof PickableEntitySchema>

export const PickableEntitiesListInputSchema = z.object({
  /** Only these kinds; absent = every kind. A kind not asked for is never read. */
  kinds: z.array(PickableKindSchema).optional(),
})
export type PickableEntitiesListInput = z.infer<typeof PickableEntitiesListInputSchema>

export const PickableEntitiesListOutputSchema = z.object({
  entries: z.array(PickableEntitySchema),
  /** The sources that could not be read (fully or in part): absence in `entries` proves nothing for them. */
  unreadable: z.array(PickableSourceSchema),
})
export type PickableEntitiesListOutput = z.infer<typeof PickableEntitiesListOutputSchema>

export const pickableEntitiesCapability = {
  name: 'pickable-entities',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Devices, actions and notification targets, typed, with the unreadable sources named. Admin. */
    list: method(PickableEntitiesListInputSchema, PickableEntitiesListOutputSchema, {
      auth: 'admin',
    }),
  },
  vocabulary: {
    notOperatorFacing:
      'a read bridge the admin pickers use; the operator sees the pickers, not the cap',
  },
} as const satisfies CapabilityDefinition

export type IPickableEntitiesProvider = InferProvider<typeof pickableEntitiesCapability>
