/**
 * FeaturePolicy (planning#921): the catalog (static features + one app root
 * per installed app), the viewer role's overrides, and what a person holds.
 *
 * Disarm checks (each was run):
 *   - make `effectiveFor` ignore "no good refresh yet" by seeding app roots
 *     from the static list → the fail-closed case fails;
 *   - drop the `kind: 'unreadable'` branch in `readOverrides` (treat it as
 *     `{}`) → the store-failure case fails.
 */
import type {
  FeatureCatalogDeclaration,
  IScopedLogger,
  StoredKeyRead,
  UserAccess,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  FeaturePolicy,
  type AppSourceRef,
  type FeaturePolicyApi,
  permissionsProviderOf,
  type FeaturePolicySettings,
} from '../feature-policy.js'

const STATIC: readonly FeatureCatalogDeclaration[] = [
  {
    id: 'analytics.faces',
    app: 'viewer',
    label: { key: 'f', fallback: 'Faces' },
    defaultRoles: ['admin'],
    capName: 'face-gallery',
  },
  {
    id: 'media.library',
    app: 'media',
    label: { key: 'm', fallback: 'Media' },
    defaultRoles: ['admin', 'viewer'],
    capName: 'media-library',
  },
]

function app(id: string, adminOnly: boolean, roles?: readonly ('admin' | 'user')[]) {
  return {
    ...(roles !== undefined ? { roles: [...roles] } : {}),
    id,
    label: { key: `app.${id}`, fallback: id },
    icon: { kind: 'glyph' as const, name: 'x' },
    entry: { kind: 'native' as const, route: `/${id}` },
    reach: { kind: 'hub' as const },
    adminOnly,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}

interface World {
  apps: Record<string, ReturnType<typeof app>[]>
  capProviders: Record<string, string[]>
  stored: StoredKeyRead
  writes: Record<string, unknown>[]
  failApps: boolean
  failSources: string[]
  hang: boolean
}

function world(): World {
  return {
    apps: { 'viewer-addon': [app('viewer', false)], 'media-addon': [app('media', false)] },
    capProviders: {
      'app-source': ['viewer-addon', 'media-addon'],
      'face-gallery': ['analytics-addon'],
      'media-library': ['media-addon'],
    },
    stored: { kind: 'absent' },
    writes: [],
    failApps: false,
    failSources: [],
    hang: false,
  }
}

/** The production shape: one registry entry per source, each answering ITS OWN declarations. */
function sources(w: World): AppSourceRef[] {
  return Object.entries(w.apps).map(([id, list]) => ({
    id,
    listApps: async () => {
      if (w.failApps || w.failSources.includes(id)) throw new Error('boom')
      return list
    },
  }))
}

function build(w: World, extra: { queryTimeoutMs?: number } = {}) {
  const api: FeaturePolicyApi = {
    addons: {
      listCapabilityProviders: {
        query: async ({ capName }) => {
          if (w.hang) return new Promise<never>(() => undefined)
          return (w.capProviders[capName] ?? []).map((addonId) => ({ addonId, isActive: true }))
        },
      },
    },
  }
  const settings: FeaturePolicySettings = {
    readAddonStoreKeyResult: async () => w.stored,
    writeAddonStore: async (patch) => {
      w.writes.push(patch)
      const value = patch['featureRoleOverrides']
      w.stored = { kind: 'present', value }
    },
  }
  const warn = vi.fn()
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return {
    policy: new FeaturePolicy({
      staticFeatures: STATIC,
      api,
      listAppSources: () => sources(w),
      settings,
      logger,
      ...extra,
    }),
    warn,
  }
}

const viewer: UserAccess = { kind: 'grants', items: [] }
const admin: UserAccess = { kind: 'admin' }

// Disarm: answer `true` always, or leave the flags set at the start of a read, and this fails.
describe('FeaturePolicy.settled', () => {
  it('is true only while the last refresh read every app source and the overrides', async () => {
    const w = world()
    const { policy } = build(w)
    expect(policy.settled()).toBe(false)
    await policy.refresh()
    expect(policy.settled()).toBe(true)
    w.failSources = ['media-addon']
    await policy.refresh()
    expect(policy.settled()).toBe(false)
    w.failSources = []
    w.stored = { kind: 'unreadable', reason: 'store-read-failed' }
    await policy.refresh()
    expect(policy.settled()).toBe(false)
    w.stored = { kind: 'present', value: { 'analytics.faces': 'nonsense' } }
    await policy.refresh()
    expect(policy.settled()).toBe(false)
    w.stored = { kind: 'absent' }
    await policy.refresh()
    expect(policy.settled()).toBe(true)
  })
})

describe('FeaturePolicy catalog', () => {
  it('merges the static features with one app root per installed app', async () => {
    const { policy } = build(world())
    await policy.refresh()
    const ids = policy.catalog().map((e) => `${e.kind}:${e.id}:${e.addonId}`)
    expect(ids).toEqual(
      expect.arrayContaining([
        'app-root:app:viewer:viewer-addon',
        'app-root:app:media:media-addon',
        'feature:analytics.faces:analytics-addon',
        'feature:media.library:media-addon',
      ]),
    )
  })

  it('lists every source app, an adminOnly one and a user-only one included, once', async () => {
    const w = world()
    w.apps = {
      'admin-ui': [app('admin', true)],
      'viewer-addon': [app('viewer', false, ['user'])],
      'media-addon': [app('media', false)],
    }
    const { policy } = build(w)
    await policy.refresh()
    const roots = policy.catalog().filter((e) => e.kind === 'app-root')
    expect(roots.map((e) => e.id).sort()).toEqual(['app:admin', 'app:media', 'app:viewer'])
    expect(policy.catalog().map((e) => e.id)).toContain('analytics.faces')
  })

  it('keeps the roots of a source that fails, and warns', async () => {
    const w = world()
    const { policy, warn } = build(w)
    await policy.refresh()
    w.failSources = ['viewer-addon']
    await policy.refresh()
    const ids = policy.catalog().map((e) => e.id)
    expect(ids).toContain('app:viewer')
    expect(ids).toContain('analytics.faces')
    expect(warn).toHaveBeenCalledWith(
      'feature-policy: app-source failed, keeping its previous roots',
      { meta: { addonId: 'viewer-addon', error: 'boom' } },
    )
  })

  it('drops the roots of a source that is no longer registered', async () => {
    const w = world()
    const { policy } = build(w)
    await policy.refresh()
    delete w.apps['viewer-addon']
    await policy.refresh()
    expect(policy.catalog().map((e) => e.id)).not.toContain('app:viewer')
  })

  it('defaults an adminOnly app root to admin only', async () => {
    const w = world()
    w.apps['viewer-addon'] = [app('viewer', true)]
    const { policy } = build(w)
    await policy.refresh()
    expect(policy.catalog().find((e) => e.id === 'app:viewer')?.defaultRoles).toEqual(['admin'])
    expect(policy.catalog().find((e) => e.id === 'app:media')?.defaultRoles).toEqual([
      'admin',
      'viewer',
    ])
  })

  it('defaults an app declared roles:[admin] (adminOnly unset) to admin only, as the old rule hid it', async () => {
    const w = world()
    w.apps['viewer-addon'] = [
      app('viewer', false, ['admin']),
      app('both', false, ['admin', 'user']),
    ]
    const { policy } = build(w)
    await policy.refresh()
    expect(policy.catalog().find((e) => e.id === 'app:viewer')?.defaultRoles).toEqual(['admin'])
    expect(policy.catalog().find((e) => e.id === 'app:both')?.defaultRoles).toEqual([
      'admin',
      'viewer',
    ])
  })

  it('omits a feature whose app is not installed', async () => {
    const w = world()
    w.apps['media-addon'] = []
    const { policy } = build(w)
    await policy.refresh()
    expect(policy.catalog().some((e) => e.id === 'media.library')).toBe(false)
    expect(policy.catalog().some((e) => e.id === 'analytics.faces')).toBe(true)
  })
})

describe('FeaturePolicy overrides', () => {
  it('persists setRoleOverrides and effectiveFor reflects it without a restart', async () => {
    const w = world()
    const { policy } = build(w)
    await policy.refresh()
    expect(policy.effectiveFor(viewer).has('analytics.faces')).toBe(false)
    await policy.setRoleOverrides({ 'analytics.faces': 'grant' })
    expect(w.writes).toEqual([{ featureRoleOverrides: { 'analytics.faces': 'grant' } }])
    expect(policy.effectiveFor(viewer).has('analytics.faces')).toBe(true)
  })

  it('loads stored overrides at refresh', async () => {
    const w = world()
    w.stored = { kind: 'present', value: { 'media.library': 'revoke' } }
    const { policy } = build(w)
    await policy.refresh()
    expect(policy.effectiveFor(viewer).has('media.library')).toBe(false)
  })

  it('keeps the prior overrides when the store read fails, and never writes them back', async () => {
    const w = world()
    w.stored = { kind: 'present', value: { 'analytics.faces': 'grant' } }
    const { policy, warn } = build(w)
    await policy.refresh()
    w.stored = { kind: 'unreadable', reason: 'store-read-failed', error: 'down' }
    await policy.refresh()
    expect(policy.roleOverrides()).toEqual({ 'analytics.faces': 'grant' })
    expect(policy.effectiveFor(viewer).has('analytics.faces')).toBe(true)
    expect(warn).toHaveBeenCalled()
  })

  it('keeps the prior catalog when an app-source read fails', async () => {
    const w = world()
    const { policy, warn } = build(w)
    await policy.refresh()
    w.failApps = true
    await policy.refresh()
    expect(policy.catalog().some((e) => e.id === 'app:viewer')).toBe(true)
    expect(warn).toHaveBeenCalled()
  })
})

describe('FeaturePolicy before the first refresh', () => {
  it('holds nothing for a viewer (fail closed)', () => {
    const { policy } = build(world())
    expect(policy.effectiveFor(viewer).size).toBe(0)
    expect(policy.effectiveFor(admin).size).toBeGreaterThan(0)
  })

  it('holds nothing for a viewer when the first refresh fails', async () => {
    const w = world()
    w.failApps = true
    const { policy } = build(w)
    await policy.refresh()
    expect(policy.effectiveFor(viewer).size).toBe(0)
  })
})

describe('FeaturePolicy refresh is bounded', () => {
  it('a hung api call cannot wedge refresh: it settles, keeps the previous catalog and warns', async () => {
    const w = world()
    const { policy, warn } = build(w, { queryTimeoutMs: 20 })
    await policy.refresh()
    expect(policy.catalog().some((e) => e.id === 'app:viewer')).toBe(true)
    w.hang = true
    await policy.refresh()
    expect(policy.catalog().some((e) => e.id === 'app:viewer')).toBe(true)
    expect(warn).toHaveBeenCalled()
  })

  it('recovers on the next refresh once the api answers again', async () => {
    const w = world()
    const { policy } = build(w, { queryTimeoutMs: 20 })
    w.hang = true
    await policy.refresh()
    expect(policy.catalog().some((e) => e.kind === 'app-root')).toBe(false)
    w.hang = false
    await policy.refresh()
    expect(policy.catalog().some((e) => e.id === 'app:viewer')).toBe(true)
  })
})

describe('permissions.getCatalog reconciles (D8)', () => {
  it('answers from a fresh read, so a dropped lifecycle event heals on the next admin read', async () => {
    const w = world()
    const { policy } = build(w)
    await policy.refresh()
    const provider = permissionsProviderOf(policy)
    expect((await provider.getCatalog()).entries.some((e) => e.id === 'media.library')).toBe(true)
    // The media app is uninstalled and no event reached the policy.
    delete w.apps['media-addon']
    const answer = await provider.getCatalog()
    expect(answer.entries.some((e) => e.id === 'media.library')).toBe(false)
    expect(answer.entries.some((e) => e.id === 'app:media')).toBe(false)
  })
})
