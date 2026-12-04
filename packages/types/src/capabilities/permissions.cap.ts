/**
 * permissions — the feature catalog and the viewer role's overrides
 * (planning#921).
 *
 * Hub singleton, served by the local-auth builtin. `getCatalog` is every
 * feature the installed addons declare plus one app root per installed app;
 * a feature whose app is not installed is omitted. The role overrides are
 * the operator's edits over each feature's declared default for the viewer
 * role; an entry absent from the map means "the default".
 */
import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { FeatureCatalogEntrySchema, RoleOverridesSchema } from '../auth/features.js'

export const PermissionsCatalogSchema = z.object({
  entries: z.array(FeatureCatalogEntrySchema).readonly(),
})
export type PermissionsCatalog = z.infer<typeof PermissionsCatalogSchema>

export const PermissionsRoleOverridesSchema = z.object({ viewer: RoleOverridesSchema })
export type PermissionsRoleOverrides = z.infer<typeof PermissionsRoleOverridesSchema>

export const permissionsCapability = {
  name: 'permissions',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Every declared feature and app root of the installed addons. */
    getCatalog: method(z.void(), PermissionsCatalogSchema, { auth: 'admin' }),
    /** The viewer role's stored overrides. */
    getRoleOverrides: method(z.void(), PermissionsRoleOverridesSchema, { auth: 'admin' }),
    /** Replace the viewer role's overrides; a feature absent from the map is at its default. */
    setRoleOverrides: method(PermissionsRoleOverridesSchema, z.void(), {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: {
    notOperatorFacing:
      'who may use which feature of the apps — a cluster policy, not an action on a device',
  },
} as const satisfies CapabilityDefinition

export type IPermissionsProvider = InferProvider<typeof permissionsCapability>
