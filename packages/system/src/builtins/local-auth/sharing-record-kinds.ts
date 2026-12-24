/**
 * The generic `sharing` grants kind (planning#946), owned by `local-auth`
 * because it owns the users a grant names.
 *
 * Declared on its OWN, never folded into `localAuthRecordKinds` (the phase-6
 * adoption set), the same way `user-preferences` is.
 */
import {
  type DefinedRecordKind,
  defineRecordKinds,
  ShareResourceKindSchema,
  type ShareLevel,
  ShareLevelSchema,
  type ShareResourceKind,
} from '@dominevo/types'
import { z } from 'zod'
import type { IsolatedRecordKinds } from '../records-isolated.js'
import { SHARING_GRANTS_COLLECTION } from './auth-schema.js'

/** One grant row. The record id is {@link sharingGrantRecordId}. */
export type SharingGrantBody = {
  readonly kind: ShareResourceKind
  readonly resourceId: string
  readonly userId: string
  readonly grantedBy: string
  readonly grantedAt: number
  /** Only a `dashboard` grant has one. */
  readonly level?: ShareLevel
}
const _sharingGrantBody: z.ZodType<SharingGrantBody> = z.object({
  kind: ShareResourceKindSchema,
  resourceId: z.string().min(1),
  userId: z.string().min(1),
  grantedBy: z.string().min(1),
  grantedAt: z.number().int(),
  level: ShareLevelSchema.optional(),
})
export const SharingGrantBodySchema: z.ZodType<SharingGrantBody> = _sharingGrantBody

const _sharingRecordKinds = defineRecordKinds({
  [SHARING_GRANTS_COLLECTION]: {
    schema: SharingGrantBodySchema,
    class: 'config',
    writeTrigger:
      'a resource owner or an admin shares a device, a notification target or a dashboard with a user (sharing.grant) or stops sharing it (sharing.revoke)',
    device: 'none',
    at: 'none',
    indexes: [
      { name: 'resource', fields: ['kind', 'resourceId'] },
      { name: 'user', fields: ['userId', 'kind'] },
    ],
    retention: {
      none: 'a grant goes when its owner or an admin revokes it, with its user, or with its dashboard',
    },
    maxDataBytes: 4 * 1024,
  },
}) satisfies IsolatedRecordKinds

export type SharingRecordKindsMap = {
  readonly 'sharing-grants': DefinedRecordKind<z.ZodType<SharingGrantBody>>
}

export const sharingRecordKinds: SharingRecordKindsMap = _sharingRecordKinds

/** Ids are percent-encoded so a `:` or `|` inside one cannot make two grants collide. */
export function sharingGrantRecordId(
  kind: ShareResourceKind,
  resourceId: string,
  userId: string,
): string {
  return `${kind}|${encodeURIComponent(resourceId)}|${encodeURIComponent(userId)}`
}
