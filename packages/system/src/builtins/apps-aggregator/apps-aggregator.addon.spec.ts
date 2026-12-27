import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

interface BootExtras {
  readonly app?: AppDeclaration
  /** Whether the source refuses to answer. */
  readonly failing?: () => boolean
  readonly artifacts?: object
  readonly kernel?: object
  readonly peerBytes?: object
}

async function bootWith(
  list: () => Promise<unknown>,
  keys: readonly string[] = ['esphome'],
  extras: BootExtras = {},
) {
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
  const source: IAppSourceProvider = {
    listApps: async () => {
      if (extras.failing?.() === true) throw new Error('source down')
      return [extras.app ?? APP]
    },
  }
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
    api: { addons: { list: { query: list } }, artifacts: extras.artifacts ?? {} },
  })
  const ctx: AddonContext = Object.assign(base, {
    capabilities: {
      getCollection: () => keys.map(() => source),
      getCollectionEntries: () => keys.map((key) => [key, source] as const),
    },
    ...(extras.kernel !== undefined ? { kernel: extras.kernel } : {}),
    ...(extras.peerBytes !== undefined ? { peerBytes: extras.peerBytes } : {}),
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

describe('apps-aggregator: the digests of the files an entry names (D1297)', () => {
  const PLUGIN_APP: AppDeclaration = {
    ...APP,
    entry: { kind: 'rn-plugin', native: 'n.js', web: 'w.js', hostApi: 1, version: '1' },
  }
  const caller = { caller: { userId: 'u1', isAdmin: true } }

  it('come from the file the asset route serves, and follow it while the version stays', async () => {
    let letter = 'a'
    const { provider } = await bootWith(async () => [], ['planner@node-b'], {
      app: PLUGIN_APP,
      kernel: {
        addonAssetFile: (addonId: string, asset: string) => `/pkg/${addonId}/${asset}`,
        addonAssetDigest: async (file: string) => {
          if (!file.startsWith('/pkg/planner/')) throw new Error(`unexpected ${file}`)
          return { sha256: letter.repeat(64), bytes: 3 }
        },
      },
    })
    const listed = async () => (await provider.listApps(caller))[0]?.assets
    expect(await listed()).toEqual({
      'n.js': { sha256: 'a'.repeat(64), bytes: 3 },
      'w.js': { sha256: 'a'.repeat(64), bytes: 3 },
    })
    letter = 'b'
    expect((await listed())?.['n.js']?.sha256).toBe('b'.repeat(64))
  })

  it('a source answered from its last good snapshot is stamped from the file as it is now', async () => {
    let letter = 'a'
    let down = false
    const { provider } = await bootWith(async () => [], ['planner'], {
      app: PLUGIN_APP,
      failing: () => down,
      kernel: {
        addonAssetFile: () => '/pkg/file',
        addonAssetDigest: async () => ({ sha256: letter.repeat(64), bytes: 3 }),
      },
    })
    await provider.listApps(caller)
    letter = 'b'
    down = true
    const again = await provider.listApps(caller)
    expect(again[0]?.assets?.['n.js']?.sha256).toBe('b'.repeat(64))
  })

  it('a host without the reader lists the app with no digest', async () => {
    const { provider } = await bootWith(async () => [], ['planner'], {
      app: PLUGIN_APP,
      kernel: {},
    })
    expect((await provider.listApps(caller))[0]?.assets).toEqual({})
  })
})

describe('apps-aggregator: the picture of a face is kept once', () => {
  it('a hub that restarts names the picture the phones already hold, and drops the copy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'app-face-'))
    const icon = join(dir, 'icon.svg')
    writeFileSync(
      icon,
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#208020"/></svg>',
    )
    const stored: { id: string; sha256: string; state: string }[] = []
    let owned: readonly string[] = []
    const boot = () =>
      bootWith(async () => [], ['planner'], {
        app: { ...APP, icon: { kind: 'image', asset: 'icon.svg' } },
        kernel: { addonAssetFile: () => icon },
        peerBytes: { offerBuffer: async () => ({ kind: 'ticket', ticket: 'ticket-1' }) },
        artifacts: {
          importTicket: {
            mutate: async () => {
              const artifact = {
                id: `art_${String(stored.length).padStart(22, '0')}`,
                sha256: 'same-picture',
                state: 'committed',
              }
              stored.push(artifact)
              return { ok: true, artifact }
            },
          },
          listOwned: { query: async () => stored.filter((row) => owned.includes(row.id)) },
          setOwned: {
            mutate: async ({ ids }: { ids: readonly string[] }) => {
              owned = ids
              return { skipped: [] }
            },
          },
        },
      })
    try {
      const first = await (await boot()).provider.faceOf({ addonId: 'planner' })
      const second = await (await boot()).provider.faceOf({ addonId: 'planner' })
      expect(first?.image).toEqual({ artifactId: stored[0]?.id })
      expect(second?.image).toEqual(first?.image)
      expect(stored).toHaveLength(2)
      expect(owned).toEqual([stored[0]?.id])
    } finally {
      rmSync(dir, { recursive: true })
    }
  })
})
