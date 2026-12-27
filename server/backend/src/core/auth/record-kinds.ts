/**
 * Record kinds owned by `core-auth` (hub-resident, phase 6 / §2.8). The share links from before D892
 * are not here: `share-view-tokens` is a retired kind of the hub (`HUB_RETIRED_RECORD_KINDS`).
 */
import { CredentialScopeSchema, defineRecordKinds } from '@dominevo/types'
import { z } from 'zod'

/**
 * The unified token (D892): one row per token `auth.mintToken` issued — the
 * hashed `jti` the verifier looks up for revocation, the label, the scopes,
 * the ONE expiry (`null` only for a never-expiring share link), last use.
 */
export const CredentialTokenBodySchema = z.object({
  subjectId: z.string(),
  createdBy: z.string(),
  label: z.string(),
  jtiHash: z.string(),
  scopes: z.array(CredentialScopeSchema).min(1),
  createdAt: z.number(),
  expiresAt: z.number().nullable(),
  lastUsedAt: z.number().nullish(),
  lastUsedFrom: z.string().nullish(),
  lastUsedClient: z.string().nullish(),
  useCount: z.number().nullish(),
  revokedAt: z.number().nullish(),
  /**
   * The personal device a device credential is bound to (planning#1285). Absent on every
   * other token. Revoking a device revokes the rows that name it.
   */
  deviceBinding: z.number().int().nullish(),
  /** The token that replaced this one at a rotation: the verifier answers `rotated`, never `revoked`. */
  supersededBy: z.string().nullish(),
})

export type CredentialTokenBody = z.infer<typeof CredentialTokenBodySchema>

export const coreAuthRecordKinds = defineRecordKinds({
  'credential-tokens': {
    schema: CredentialTokenBodySchema,
    class: 'config',
    writeTrigger:
      'a user mints a token (auth.mintToken or a wrapper); the usage recorder stamps lastUsedAt / lastUsedFrom / lastUsedClient / useCount at most once a minute; revoke stamps revokedAt',
    device: 'none',
    at: 'none',
    indexes: [
      { name: 'jti', fields: ['jtiHash'], unique: true },
      { name: 'subject', fields: ['subjectId'] },
      { name: 'device', fields: ['deviceBinding'] },
    ],
    retention: {
      owner: 'core-auth',
      reason: 'the daily reap deletes rows expired or revoked more than 30 days ago',
    },
  },
})
