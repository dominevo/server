/**
 * A real FeaturePolicy over the generated FEATURE_CATALOG with two installed
 * apps (`viewer`, `media`), published to the process slot the way local-auth
 * does. A spec calls `installPolicy()` in `beforeEach` and `removePolicy()`
 * in `afterEach`.
 */
import type { AppDeclaration, IScopedLogger, RoleOverrides } from '@dominevo/types'
import { vi } from 'vitest'
import { FeaturePolicy } from '../../../builtins/local-auth/feature-policy.js'
import {
  clearFeaturePolicy,
  publishFeaturePolicy,
} from '../../../builtins/local-auth/feature-policy-slot.js'

function app(id: string): AppDeclaration {
  return {
    id,
    label: { key: `app.${id}`, fallback: id },
    icon: { kind: 'glyph', name: 'x' },
    entry: { kind: 'native', route: `/${id}` },
    reach: { kind: 'hub' },
    adminOnly: false,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}

const APPS: Readonly<Record<string, readonly AppDeclaration[]>> = {
  'viewer-addon': [app('viewer')],
  'media-addon': [app('media')],
}

function silentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

let installed: FeaturePolicy | null = null

export async function installPolicy(roleOverrides: RoleOverrides = {}): Promise<FeaturePolicy> {
  const policy = new FeaturePolicy({
    api: {
      addons: {
        listCapabilityProviders: {
          query: async ({ capName }) =>
            capName === 'app-source'
              ? Object.keys(APPS).map((addonId) => ({ addonId, isActive: true }))
              : [{ addonId: 'provider-addon', isActive: true }],
        },
      },
      apps: {
        listApps: {
          query: async () =>
            Object.entries(APPS).flatMap(([addonId, list]) =>
              list.map((a) => ({ addonId, app: a })),
            ),
        },
      },
    },
    settings: {
      readAddonStoreKeyResult: async () => ({ kind: 'present', value: roleOverrides }),
      writeAddonStore: async () => undefined,
    },
    logger: silentLogger(),
  })
  await policy.refresh()
  publishFeaturePolicy(policy)
  installed = policy
  return policy
}

export function removePolicy(): void {
  if (installed !== null) clearFeaturePolicy(installed)
  installed = null
}
