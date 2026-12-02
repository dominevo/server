import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/**
 * `address-role-source` — the connection kinds an addon needs of the hub's address
 * palette (D1124). A collection cap, shaped like `retention-source` (D1084): each addon
 * that wants its OWN kind of connection (media playback, a notification link, …)
 * registers a provider and lists its declarations; the hub's collection fan-out
 * concatenates the answers, so no central list has to be edited and `local-network`
 * (which owns the palette and the operator's flags) hardcodes none.
 *
 * A declaration stores nothing. The operator's choice lives in `local-network`
 * (`setDeclaredAddressRole`), validated against the same palette every fixed role uses
 * (`HUB_ADDRESS_ROLES` stays the framework's own four). `default` says what the role
 * resolves to while nothing is flagged: `follow: 'connection'` means "whatever the client
 * is connected to" (the behaviour before the role existed), the others name a fixed role.
 */

export const AddressRoleCardinalitySchema = z.enum(['many', 'single'])
export type AddressRoleCardinality = z.infer<typeof AddressRoleCardinalitySchema>

/** What an unflagged declared role resolves to. */
export const AddressRoleFollowSchema = z.enum([
  'connection',
  'appConnections',
  'publicEndpoint',
  'internal',
])
export type AddressRoleFollow = z.infer<typeof AddressRoleFollowSchema>

export const AddressRoleDeclSchema = z.object({
  /** Stable id: `<addonId>:<kind>`. */
  id: z.string().min(1),
  /** The addon that declares and consumes the role. */
  owner: z.string().min(1),
  /** i18n key of the label (`addressRole.<owner>.<kind>`). */
  labelKey: z.string().min(1),
  /** English fallback when the key has no translation. */
  label: z.string().min(1),
  /** i18n key of the description. */
  descriptionKey: z.string().min(1).optional(),
  /** English fallback of the description. */
  description: z.string().min(1).optional(),
  /** `many`: a set of addresses the client races; `single`: at most one address carries it. */
  cardinality: AddressRoleCardinalitySchema,
  /** What the role resolves to while the operator has flagged nothing. */
  default: z.object({ follow: AddressRoleFollowSchema }),
})
export type AddressRoleDecl = z.infer<typeof AddressRoleDeclSchema>

export const addressRoleSourceCapability = {
  name: 'address-role-source',
  scope: 'system',
  mode: 'collection',
  internal: true,
  methods: {
    /** List the address roles this addon declares. */
    listAddressRoles: method(z.void(), z.array(AddressRoleDeclSchema).readonly(), {
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition

export type IAddressRoleSourceProvider = InferProvider<typeof addressRoleSourceCapability>
