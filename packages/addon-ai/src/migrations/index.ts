import type { AddonMigration } from '@dominevo/types'
import { type ProfilesToProvidersPorts, profilesToProviders } from './profiles-to-providers.js'

export type {
  ProfileRowState,
  ProfilesToProvidersPorts,
  ProviderRowData,
} from './profiles-to-providers.js'

export const PROFILE_RAW_KEYS_TO_KEYCHAIN_ID = 'ai/2026-11-06-profile-raw-keys-to-keychain'
export const PROFILES_TO_PROVIDERS_ID = 'ai/2026-12-02-profiles-to-providers'

/** The `ai` catalogue (D987): offered to the engine when the addon initialises on the hub. */
export const ADDON_MIGRATIONS: readonly AddonMigration<ProfilesToProvidersPorts>[] = [
  {
    meta: {
      id: PROFILE_RAW_KEYS_TO_KEYCHAIN_ID,
      owner: 'ai',
      level: 'addon-state',
      seq: 1,
      dependsOn: [],
      store: 'settings',
      scope: 'cluster',
      onFailure: 'tolerate',
      bodyKind: 'procedure',
      description:
        'Retired: flat LLM profile rows and plaintext keys are now handled by ai/2026-12-02-profiles-to-providers, which moves them straight into providers',
      fixtureMark: 'a profile field the migration does not know',
    },
    procedure: async () => ({ outcome: 'already-done', summary: {} }),
  },
  {
    meta: {
      id: PROFILES_TO_PROVIDERS_ID,
      owner: 'ai',
      level: 'addon-state',
      seq: 2,
      dependsOn: [PROFILE_RAW_KEYS_TO_KEYCHAIN_ID],
      store: 'settings',
      scope: 'cluster',
      onFailure: 'tolerate',
      bodyKind: 'procedure',
      description:
        'Split each LLM profile into a provider (endpoint, key, node; one per type, endpoint and key) and a profile that points at it, keeping the profile ids and moving each key keychain to keychain',
      fixtureMark: 'a profile field the migration does not know',
    },
    procedure: profilesToProviders,
  },
]
