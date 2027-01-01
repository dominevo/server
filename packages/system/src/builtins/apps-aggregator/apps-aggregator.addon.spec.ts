import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type AddonContext,
  type AppDeclaration,
  type IScopedLogger,
  type IAppSourceProvider,
  type IAppsAggregatorProvider,
  appBuildSigningText,
} from '@dominevo/types'
import { nodeAppBuildVerifier } from '@dominevo/types/node'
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
  /** The addon's store, read three-way; absent: the store cannot be read. */
  readonly store?: Record<string, unknown>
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
      ...(extras.store === undefined
        ? {}
        : {
            readAddonStoreResult: async () => ({
              kind: 'value' as const,
              value: extras.store ?? {},
            }),
          }),
      writeAddonStore: async (patch: Record<string, unknown>) => {
        if (extras.store !== undefined) Object.assign(extras.store, patch)
      },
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
      { manifest: { id: 'esphome', packageName: '@example/esphome', packageVersion: '4.5.6' } },
    ])
    const apps = await provider.listApps({ caller: { userId: 'u1', isAdmin: true } })
    expect(apps[0]).toMatchObject({
      addonId: 'esphome',
      addonVersion: '4.5.6',
      packageName: '@example/esphome',
    })
  })

  it('a roster that rejects still returns the apps, without addonVersion, and warns', async () => {
    const { provider, warn } = await bootWith(async () => {
      throw new Error('roster down')
    })
    const apps = await provider.listApps({ caller: { userId: 'u1', isAdmin: true } })
    expect(apps.map((a) => a.addonId)).toEqual(['esphome'])
    expect(apps[0]).not.toHaveProperty('addonVersion')
    expect(apps[0]).not.toHaveProperty('packageName')
    expect(warn).toHaveBeenCalledWith(
      'addon roster unavailable, apps carry no package name or version',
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

describe('apps-aggregator: the key of an author', () => {
  const admin = { userId: 'u1', isAdmin: true }

  it('is listed from the addon store', async () => {
    const record = {
      packageName: '@example/esphome',
      publicKey: Buffer.alloc(32, 1).toString('base64'),
      fingerprint: 'a'.repeat(64),
      since: 5,
      how: 'first-install',
    }
    const { provider } = await bootWith(async () => [], ['esphome'], {
      store: { authorKeys: { '@example/esphome': record } },
    })
    expect(await provider.listAuthorKeys({})).toEqual([record])
  })

  it('is not changed for a caller who is no administrator, whatever let the call through', async () => {
    const store: Record<string, unknown> = {}
    const { provider } = await bootWith(async () => [], ['esphome'], { store })
    const viewer = { userId: 'u2', isAdmin: false }
    expect(() =>
      provider.acceptAuthorKey({ packageName: 'p', fingerprint: 'a'.repeat(64), caller: viewer }),
    ).toThrow('only an administrator')
    expect(() => provider.forgetAuthorKey({ packageName: 'p', caller: viewer })).toThrow(
      'only an administrator',
    )
    expect(await provider.forgetAuthorKey({ packageName: 'p', caller: admin })).toEqual({
      ok: false,
      reason: 'no-key-remembered',
    })
    expect(store).toEqual({})
  })

  it('is remembered from an app the caller does not see', async () => {
    const pair = generateKeyPairSync('ed25519')
    const { x } = pair.publicKey.export({ format: 'jwk' })
    const publicKey = Buffer.from(x ?? '', 'base64url').toString('base64')
    const digest = 'a'.repeat(64)
    const text = appBuildSigningText({
      packageName: '@example/esphome',
      addonId: 'esphome',
      appId: APP.id,
      version: '1.0.0',
      hostApi: 35,
      nativeSha256: digest,
      webSha256: digest,
    })
    if (text.status !== 'ok') throw new Error(text.status)
    const keyId = nodeAppBuildVerifier.fingerprintOf(publicKey) ?? ''
    const value = sign(null, Buffer.from(text.text, 'utf8'), pair.privateKey).toString('base64')
    const entry: AppDeclaration['entry'] = {
      kind: 'rn-plugin',
      native: 'dist/native.js',
      web: 'dist/web.js',
      hostApi: 35,
      version: '1.0.0',
      publicKey,
      signature: { keyId, value },
    }
    const store: Record<string, unknown> = {}
    const { provider } = await bootWith(
      async () => [{ manifest: { id: 'esphome', packageName: '@example/esphome' } }],
      ['esphome'],
      {
        store,
        app: { ...APP, adminOnly: true, entry },
        kernel: {
          addonAssetFile: (_addonId: string, asset: string) => asset,
          addonAssetDigest: async () => ({ sha256: digest, bytes: 1 }),
        },
      },
    )
    expect(await provider.listApps({ caller: { userId: 'u2', isAdmin: false } })).toEqual([])
    expect(store['authorKeys']).toHaveProperty(['@example/esphome', 'fingerprint'], keyId)
  })

  it('a store that cannot be read three-way stamps no author and lists the apps all the same', async () => {
    const { provider, warn } = await bootWith(async () => [], ['esphome'])
    const apps = await provider.listApps({ caller: admin })
    expect(apps.map((info) => info.addonId)).toEqual(['esphome'])
    expect(apps[0]).not.toHaveProperty('author')
    expect(warn).toHaveBeenCalledWith(
      'author keys could not be read, no app carries an author',
      expect.objectContaining({ meta: { reason: 'three-way-read-unavailable' } }),
    )
  })
})
