import {
  type AddonContext,
  type AppDeclaration,
  type IScopedLogger,
  type IAppSourceProvider,
  type IAppsAggregatorProvider,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  makeAddonContext,
  registrationsOf,
} from '../device-manager/__tests__/typed-addon-context.js'
import { AppsAggregatorAddon } from './apps-aggregator.addon.js'

const APP: AppDeclaration = {
  id: 'one',
  label: { key: 'apps.one', fallback: 'one' },
  icon: { kind: 'glyph', name: 'box' },
  entry: { kind: 'native', route: '/one' },
  reach: { kind: 'hub' },
  adminOnly: false,
  nav: [],
  takesSharedSearch: false,
  settings: null,
}

function isAppsProvider(value: unknown): value is IAppsAggregatorProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'listApps') === 'function'
  )
}

async function bootWith(list: () => Promise<unknown>, keys: readonly string[] = ['esphome']) {
  const warn = vi.fn()
  const logger: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  // As a provider in the hub process registers: no `id` on the object, only the registry key.
  const source: IAppSourceProvider = { listApps: async () => [APP] }
  const base = makeAddonContext({
    id: 'apps-aggregator',
    logger,
    settings: {
      readAddonStore: async () => ({}),
      writeAddonStore: async () => undefined,
      readDeviceStoreBatch: async () => new Map(),
      listDeviceStoreIds: async () => [],
      readDeviceStore: async () => ({}),
      writeDeviceStore: async () => undefined,
      clearDeviceStore: async () => undefined,
      readDeviceRuntimeState: async () => ({}),
      writeDeviceRuntimeState: async () => undefined,
      clearDeviceRuntimeState: async () => undefined,
      getSection: async () => ({}),
      setSection: async () => undefined,
    },
    api: { addons: { list: { query: list } } },
  })
  const ctx: AddonContext = Object.assign(base, {
    capabilities: {
      getCollection: () => keys.map(() => source),
      getCollectionEntries: () => keys.map((key) => [key, source] as const),
    },
  })
  const addon = new AppsAggregatorAddon()
  const provider = registrationsOf(await addon.initialize(ctx))
    .map((r) => r.provider)
    .find(isAppsProvider)
  if (provider === undefined) throw new Error('apps provider not registered')
  return { provider, warn }
}

describe('apps-aggregator: addonVersion from the addon roster', () => {
  it('stamps the owning package version', async () => {
    const { provider } = await bootWith(async () => [
      { manifest: { id: 'esphome', packageVersion: '4.5.6' } },
    ])
    const apps = await provider.listApps({ caller: { userId: 'u1', isAdmin: true } })
    expect(apps[0]).toMatchObject({ addonId: 'esphome', addonVersion: '4.5.6' })
  })

  it('a roster that rejects still returns the apps, without addonVersion, and warns', async () => {
    const { provider, warn } = await bootWith(async () => {
      throw new Error('roster down')
    })
    const apps = await provider.listApps({ caller: { userId: 'u1', isAdmin: true } })
    expect(apps.map((a) => a.addonId)).toEqual(['esphome'])
    expect(apps[0]).not.toHaveProperty('addonVersion')
    expect(warn).toHaveBeenCalledWith(
      'addon roster unavailable, apps carry no addonVersion',
      expect.objectContaining({ meta: { error: 'roster down' } }),
    )
  })
})

describe('apps-aggregator: the addon id comes from the registry key', () => {
  it('a provider with no id of its own is listed under the addon that registered it', async () => {
    const { provider } = await bootWith(async () => [], ['calendars'])
    const apps = await provider.listApps({ caller: { userId: 'u1', isAdmin: true } })
    expect(apps.map((a) => a.addonId)).toEqual(['calendars'])
  })

  it('the same addon on another node is the same app, under its bare id', async () => {
    const { provider } = await bootWith(async () => [], ['esphome', 'esphome@node-b'])
    const apps = await provider.listApps({ caller: { userId: 'u1', isAdmin: true } })
    expect(apps.map((a) => a.addonId)).toEqual(['esphome'])
  })
})
