import {
  createSecretsAccess,
  isSecretMarker,
  makeSecretMarker,
  type AddonContext,
  type AddonInitResult,
  type KeychainResolveResult,
  type KeychainTransport,
} from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { describe, expect, it } from 'vitest'
import { MediaLibraryAddon } from '../media-library.addon.js'
import { resolveMetadataSteps, resolveSources, type MediaLibrarySettings } from '../settings.js'

/** Distinct values: a field that lands in the wrong row, or not at all, shows up by name. */
const TMDB = 'canary-tmdb-token'
const TVDB = 'canary-tvdb-key'
const OMDB = 'canary-omdb-key'
const FANART = 'canary-fanart-key'

interface World {
  store: Record<string, unknown>
  kc: Map<string, { value: string; version: number }>
  locked?: boolean
}

function transport(w: World): KeychainTransport {
  return {
    async put({ ref, value }) {
      const version = (w.kc.get(ref)?.version ?? 0) + 1
      w.kc.set(ref, { value, version })
      return { ref, version }
    },
    async resolve({ refs }) {
      const out: KeychainResolveResult = {}
      for (const ref of refs) {
        const v = w.kc.get(ref)
        out[ref] = w.locked
          ? { kind: 'unavailable', reason: 'wrong-key' }
          : v
            ? { kind: 'value', value: v.value, version: v.version }
            : { kind: 'missing' }
      }
      return out
    },
    async delete({ refs }) {
      let deleted = 0
      for (const ref of refs) if (w.kc.delete(ref)) deleted++
      return { deleted }
    },
    async getState() {
      return { state: 'ready' }
    },
  }
}

function contextFor(w: World): AddonContext {
  const base = fakeAddonContext({ id: 'media-library' })
  const eventBus: AddonContext['eventBus'] = {
    emit: () => undefined,
    subscribe: () => () => undefined,
    getRecent: () => [],
  }
  const settings: NonNullable<AddonContext['settings']> = {
    ...(base.settings ?? fakeAddonContext().settings!),
    readAddonStore: async () => structuredClone(w.store),
    readAddonStoreResult: async () => ({ kind: 'value', value: structuredClone(w.store) }),
    writeAddonStore: async (patch) => {
      const next = { ...w.store, ...structuredClone(patch) }
      for (const key of Object.keys(patch)) if (patch[key] === undefined) delete next[key]
      w.store = next
    },
  }
  return {
    ...base,
    eventBus,
    settings,
    secrets: createSecretsAccess({ owner: 'media-library', transport: transport(w), eventBus }),
  }
}

/** The addon minus its scan and database wiring: only the settings contract. */
class SettingsOnlyAddon extends MediaLibraryAddon {
  protected override async onInitialize(): Promise<AddonInitResult> {
    await this.migrateProviderSettingsOrKeepOld()
    return {}
  }

  settings(): Promise<MediaLibrarySettings> {
    return this.readSettings()
  }
}

const legacyRef = (key: string): string => `secret://media-library/global/${key}`

/** What an installation of the previous version stored: keys in the keychain, a custom order. */
function legacyWorld(): World {
  const keys = { tmdbToken: TMDB, tvdbApiKey: TVDB, omdbApiKey: OMDB, fanartApiKey: FANART }
  const w: World = {
    store: {
      seriesArrUrl: 'http://sonarr.example.com:8989',
      metadataOrder: 'fanart, tvdb,tmdb , local,omdb,bogus,arr,tvmaze,anilist',
      metadataLocalEnabled: false,
      metadataArrEnabled: true,
      metadataTvmazeEnabled: true,
      metadataAnilistEnabled: true,
    },
    kc: new Map(),
  }
  for (const [key, value] of Object.entries(keys)) {
    w.store[key] = makeSecretMarker(legacyRef(key))
    w.kc.set(legacyRef(key), { value, version: 1 })
  }
  return w
}

async function boot(w: World): Promise<SettingsOnlyAddon> {
  const addon = new SettingsOnlyAddon()
  await addon.initialize(contextFor(w))
  return addon
}

function rowOf(w: World, id: string): Record<string, unknown> | undefined {
  const rows = w.store['metadataProviders']
  if (!Array.isArray(rows)) return undefined
  return rows.find(
    (row): row is Record<string, unknown> =>
      typeof row === 'object' && row !== null && 'id' in row && row.id === id,
  )
}

describe('the provider list replaces the old metadata settings', () => {
  it('puts each old value in its own row, in the old order, with the keys in the keychain', async () => {
    const w = legacyWorld()
    const addon = await boot(w)

    const rows = w.store['metadataProviders']
    expect(Array.isArray(rows) ? rows.map((row) => row.id) : null).toEqual([
      'fanart',
      'tvdb',
      'tmdb',
      'local',
      'omdb',
      'arr',
      'tvmaze',
      'anilist',
    ])
    // every key arrived in ITS row, as a keychain marker
    const resolved = await addon.settings()
    const keyOf = (id: string) => resolved.metadataProviders.find((row) => row.id === id)?.apiKey
    expect([keyOf('tmdb'), keyOf('tvdb'), keyOf('omdb'), keyOf('fanart')]).toEqual([
      TMDB,
      TVDB,
      OMDB,
      FANART,
    ])
    for (const id of ['tmdb', 'tvdb', 'omdb', 'fanart']) {
      expect(isSecretMarker(rowOf(w, id)?.['apiKey'])).toBe(true)
    }
    expect(JSON.stringify(w.store)).not.toMatch(/canary-/)
    // the switches arrived in theirs
    const on = (id: string) => resolved.metadataProviders.find((row) => row.id === id)?.enabled
    expect([on('local'), on('arr'), on('tvmaze'), on('anilist')]).toEqual([false, true, true, true])
    // and the chain follows: order of the rows, local switched off, a step the order named
    expect(resolveMetadataSteps(resolved)).toEqual([
      'fanart',
      'tvdb',
      'tmdb',
      'omdb',
      'arr',
      'tvmaze',
      'anilist',
    ])
    expect(resolveSources(resolved).omdbApiKey).toBe(OMDB)
  })

  it('removes the old keys and releases their keychain values', async () => {
    const w = legacyWorld()
    await boot(w)

    for (const key of [
      'metadataOrder',
      'metadataLocalEnabled',
      'metadataArrEnabled',
      'metadataTvmazeEnabled',
      'metadataAnilistEnabled',
      'tmdbToken',
      'tvdbApiKey',
      'omdbApiKey',
      'fanartApiKey',
    ]) {
      expect(w.store).not.toHaveProperty(key)
    }
    for (const key of ['tmdbToken', 'tvdbApiKey', 'omdbApiKey', 'fanartApiKey']) {
      expect(w.kc.has(legacyRef(key))).toBe(false)
    }
    // the four values live on, once each, under the rows' refs
    expect([...w.kc.values()].map((entry) => entry.value).toSorted()).toEqual(
      [FANART, OMDB, TMDB, TVDB].toSorted(),
    )
    expect(w.store['seriesArrUrl']).toBe('http://sonarr.example.com:8989')
  })

  it('is idempotent: a second boot changes nothing, and a stale key beside a stored list never rebuilds it', async () => {
    const w = legacyWorld()
    await boot(w)
    const after = structuredClone(w.store)
    const refs = [...w.kc.keys()].toSorted()
    await boot(w)
    expect(w.store).toEqual(after)
    expect([...w.kc.keys()].toSorted()).toEqual(refs)

    w.store['metadataOrder'] = 'arr'
    await boot(w)
    expect(w.store).not.toHaveProperty('metadataOrder')
    expect(w.store['metadataProviders']).toEqual(after['metadataProviders'])
  })

  it('maps the legacy default order and a plain-text key', async () => {
    const w: World = {
      store: { metadataOrder: 'local,arr,tvmaze,tmdb', tmdbToken: TMDB },
      kc: new Map(),
    }
    const addon = await boot(w)
    const resolved = await addon.settings()
    expect(resolved.metadataProviders.map((row) => row.id)).toEqual([
      'local',
      'arr',
      'tmdb',
      'tvmaze',
      'tvdb',
      'omdb',
      'anilist',
      'fanart',
    ])
    expect(resolveMetadataSteps(resolved)).toEqual(['local', 'arr', 'tmdb', 'tvmaze'])
    expect(isSecretMarker(rowOf(w, 'tmdb')?.['apiKey'])).toBe(true)
    expect(JSON.stringify(w.store)).not.toContain(TMDB)
  })

  it('keeps a custom order and switches off the steps it left out, keeping their key', async () => {
    const w: World = {
      store: { metadataOrder: 'tvmaze,local', tmdbToken: TMDB, metadataArrEnabled: true },
      kc: new Map(),
    }
    const addon = await boot(w)
    const resolved = await addon.settings()
    expect(resolved.metadataProviders.map((row) => row.id).slice(0, 2)).toEqual(['tvmaze', 'local'])
    expect(resolveMetadataSteps(resolved)).toEqual(['tvmaze', 'local'])
    expect(resolved.metadataProviders.find((row) => row.id === 'tmdb')?.apiKey).toBe(TMDB)
  })

  it('postpones everything while an old key cannot be read, and changes nothing', async () => {
    const w = legacyWorld()
    w.locked = true
    const before = structuredClone(w.store)
    await boot(w)
    expect(w.store).toEqual(before)
    expect(w.kc.has(legacyRef('tmdbToken'))).toBe(true)
    w.locked = false
    await boot(w)
    expect(w.store).not.toHaveProperty('tmdbToken')
    expect(rowOf(w, 'tmdb')).toBeDefined()
  })

  it('never releases an old key whose row holds none, and moves it into the empty row', async () => {
    const w: World = {
      store: {
        tmdbToken: makeSecretMarker(legacyRef('tmdbToken')),
        metadataProviders: [{ id: 'tmdb', name: 'TMDB', enabled: true, apiKey: '' }],
      },
      kc: new Map([[legacyRef('tmdbToken'), { value: TMDB, version: 1 }]]),
    }
    const addon = await boot(w)
    const row = (await addon.settings()).metadataProviders.find((r) => r.id === 'tmdb')
    expect(row?.apiKey).toBe(TMDB)
    expect(isSecretMarker(rowOf(w, 'tmdb')?.['apiKey'])).toBe(true)
    expect(w.store).not.toHaveProperty('tmdbToken')
  })

  it('keeps an old key when its row cannot take it', async () => {
    const w: World = {
      store: {
        tmdbToken: makeSecretMarker(legacyRef('tmdbToken')),
        metadataProviders: [{ id: 'local', name: 'Local files', enabled: true, apiKey: '' }],
      },
      kc: new Map([[legacyRef('tmdbToken'), { value: TMDB, version: 1 }]]),
    }
    await boot(w)
    expect(w.kc.get(legacyRef('tmdbToken'))?.value).toBe(TMDB)
    expect(w.store).toHaveProperty('tmdbToken')
  })

  it('a migration that throws leaves the boot standing and the old keys intact', async () => {
    class Throwing extends SettingsOnlyAddon {
      protected override async migrateLegacyProviderSettings(): Promise<void> {
        throw new Error('boom')
      }
    }
    const w = legacyWorld()
    const addon = new Throwing()
    await addon.initialize(contextFor(w))
    expect(w.store).toHaveProperty('metadataOrder')
  })

  it('keeps id and name in the hydrated rows of the form', async () => {
    const w = legacyWorld()
    const addon = await boot(w)
    const form = await addon.getScopedSettings('cluster', 'media-library')
    const field = form?.sections
      .flatMap((section) => section.fields)
      .find((f) => 'key' in f && f.key === 'metadataProviders')
    const value = field && 'value' in field ? field.value : undefined
    expect(Array.isArray(value) ? value.map((r) => [r.id, r.name]).slice(0, 2) : null).toEqual([
      ['fanart', 'Fanart.tv'],
      ['tvdb', 'TheTVDB'],
    ])
  })

  it('leaves a fresh installation alone', async () => {
    const w: World = { store: {}, kc: new Map() }
    const addon = await boot(w)
    expect(w.store).toEqual({})
    expect(resolveMetadataSteps(await addon.settings())).toEqual(['local', 'arr', 'tvmaze'])
  })
})
