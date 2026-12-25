import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `sharing` — who a resource is shared with. A resource is named by `kind` and
 * `id`; its owner (or an admin) grants and revokes. Ownership is not stored
 * here: the owner of each kind is resolved by the kind's own authority, and a
 * kind with no resolver is administered by admins only.
 */

/** The kinds of resource that can be shared. */
export const SHARE_RESOURCE_KINDS = ['device', 'notification-target', 'dashboard'] as const
export const ShareResourceKindSchema = z.enum(SHARE_RESOURCE_KINDS)
export type ShareResourceKind = z.infer<typeof ShareResourceKindSchema>

export const ShareResourceSchema = z.object({
  kind: ShareResourceKindSchema,
  id: z.string().min(1),
})
export type ShareResource = z.infer<typeof ShareResourceSchema>

/** How much a grant gives. Only a `dashboard` has levels. */
export const ShareLevelSchema = z.enum(['view', 'edit'])
export type ShareLevel = z.infer<typeof ShareLevelSchema>

/** One grant: `userId` may use `resource`, granted by `grantedBy`. */
export const ShareGrantSchema = z.object({
  resource: ShareResourceSchema,
  userId: z.string(),
  grantedBy: z.string(),
  grantedAt: z.number().int(),
  /** Present on a `dashboard` grant; absent = this kind has no levels. */
  level: ShareLevelSchema.optional(),
})
export type ShareGrant = z.infer<typeof ShareGrantSchema>

const GranteeInputSchema = z.object({
  resource: ShareResourceSchema,
  userId: z.string().min(1),
})

const GrantInputSchema = GranteeInputSchema.extend({
  /** Required for a `dashboard`, refused for every other kind (the provider checks). */
  level: ShareLevelSchema.optional(),
})

export const sharingCapability = {
  name: 'sharing',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Who a resource is shared with. Owner or admin only. */
    listGrants: method(z.object({ resource: ShareResourceSchema }), z.array(ShareGrantSchema), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Share a resource with a user. Owner or admin only; granting twice keeps one grant, and a new `level` replaces the old one. */
    grant: method(GrantInputSchema, ShareGrantSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** Stop sharing a resource with a user. Owner or admin only; `removed` is false when there was none. */
    revoke: method(GranteeInputSchema, z.object({ removed: z.boolean() }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'delete',
      caller: 'required',
    }),
    /** Every grant of one resource. For enforcement points in other processes; admin or in-process callers only. */
    grantsForResource: method(
      z.object({ resource: ShareResourceSchema }),
      z.array(ShareGrantSchema),
      {
        role: 'admin',
        auth: 'admin',
        kind: 'query',
      },
    ),
    /** The ids of the resources of one kind that were shared with a user. For enforcement points in other processes; admin or in-process callers only. */
    resourcesSharedWith: method(
      z.object({ userId: z.string().min(1), kind: ShareResourceKindSchema }),
      z.array(z.string()),
      { role: 'admin', auth: 'admin', kind: 'query' },
    ),
    /** What other people shared with the caller. */
    listSharedWithMe: method(z.object({}), z.array(ShareGrantSchema), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition

export type ISharingProvider = InferProvider<typeof sharingCapability>
