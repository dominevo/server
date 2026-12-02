/**
 * Store a `makeProfile` profile the way the two-record model keeps it (planning#880): its
 * connection becomes a provider (`prov-<profileId>`) and the profile row keeps only the provider id,
 * the model and the parameters. The provider type is read off the profile the same way the
 * migration does it.
 */
import type { LlmProfile } from '@dominevo/types'
import { LlmProfileBodySchema } from '../../record-kinds.js'
import { inferProviderType } from '../../migrations/profiles-to-providers.js'
import type { ProfileDraft, ProfileStore } from '../../profile-store.js'
import type { ProfileOps } from '../../provider.js'
import type { ProviderDraft } from '../../provider-store.js'

export function providerIdOf(profile: LlmProfile): string {
  return `prov-${profile.id}`
}

/** The provider a profile's connection becomes. A managed runtime keeps no model (the profile's). */
export function providerDraftOf(profile: LlmProfile): ProviderDraft {
  const { model: _pinned, ...connection } = profile.providerConfig
  return {
    id: providerIdOf(profile),
    providerType: inferProviderType(profile.kind, profile.providerConfig),
    name: `${profile.name} provider`,
    providerConfig: profile.kind === 'managed-local' ? connection : profile.providerConfig,
  }
}

/** The profile row: provider id, model, parameters; the pinned managed model is `modelRef`. */
export function profileDraftOf(profile: LlmProfile): ProfileDraft {
  const { id, kind: _kind, providerConfig, providerType: _type, enabled, ...common } = profile
  const pinned = providerConfig.model
  const body = LlmProfileBodySchema.parse({
    ...common,
    providerId: providerIdOf(profile),
    ...(profile.kind === 'managed-local' && typeof pinned === 'object' ? { modelRef: pinned } : {}),
  })
  const { apiKey: _slot, enabled: _stored, ...rest } = body
  return { ...rest, id, enabled }
}

/** Create or replace the profile's provider, then the profile. */
export async function putProfile(
  store: ProfileStore,
  profile: LlmProfile,
  opts: { readonly keepStoredKey?: boolean } = {},
): Promise<void> {
  await store.providers.upsert(providerDraftOf(profile), opts)
  await store.upsert(profileDraftOf(profile))
}

/** Store the profile's provider, then save the profile through the provider's own `save`. */
export async function saveProfile(
  store: ProfileStore,
  ops: ProfileOps,
  profile: LlmProfile,
): Promise<LlmProfile> {
  await store.providers.upsert(providerDraftOf(profile))
  return ops.save(profileDraftOf(profile))
}
