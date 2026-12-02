/**
 * A stored profile row plus its provider = the `LlmProfile` the dispatch reads (planning#880).
 *
 * The row keeps what is the profile's (model, parameters, the pinned `modelRef` of a managed
 * runtime); the provider keeps what is the account's or the machine's (endpoint, key, node). The
 * composed profile is the old nested shape again - `kind` is the provider type's wire,
 * `providerConfig` the provider's bag (key included when the keychain served it) - so no consumer
 * of a profile changed.
 */
import { isInstanceOn, type LlmProfile, LlmProfileSchema } from '@dominevo/types'
import type { ProviderRecord } from './provider-store.js'
import type { LlmProfileBody } from './record-kinds.js'

export function composeProfile(
  id: string,
  body: LlmProfileBody,
  provider: ProviderRecord,
): LlmProfile | null {
  const { apiKey: _legacySlot, modelRef, providerId, enabled: _stored, ...common } = body
  const parsed = LlmProfileSchema.safeParse({
    ...common,
    id,
    kind: provider.kind,
    providerId,
    providerType: provider.providerType,
    // The switch is the registry row's (D1066), never a field of the record.
    enabled: isInstanceOn(id),
    providerConfig:
      modelRef === undefined
        ? provider.providerConfig
        : { ...provider.providerConfig, model: modelRef },
  })
  return parsed.success ? parsed.data : null
}
