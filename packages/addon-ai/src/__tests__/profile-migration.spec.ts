/**
 * planning#880 - profiles that carried their own connection become providers plus profiles, and
 * NOTHING is lost on the way: every connection field of a marked fixture is found again on the
 * provider, every parameter on the profile, the profile keeps its id, and each key moves from the
 * profile's keychain slot to its provider's, never through a row or a log. Also D893: a stored row of
 * the flat shape is lifted on the same pass. Every value below is fabricated.
 */
import {
  defineAddonMigrations,
  isSecretMarker,
  type LlmProfile,
  type MigrationOwnerResult,
  recordSecretRef,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { inferProviderType } from '../migrations/profiles-to-providers.js'
import { ADDON_MIGRATIONS, PROFILES_TO_PROVIDERS_ID } from '../migrations/index.js'
import { migrateProfileBody } from '../profile-migration.js'
import { ProfileStore } from '../profile-store.js'
import { aiRecordKinds, LlmProfileBodySchema, LlmProviderBodySchema } from '../record-kinds.js'
import { readAllRows } from '../record-pages.js'
import { makeAiRecords } from './support/fake-records.js'

import {
  COMMON,
  FLAT_APPLE,
  FLAT_HTTP,
  FLAT_MANAGED,
  KEY,
  MARK,
  RUNTIME,
} from '../migrations/__fixtures__/seed.js'

const KEY_TWO = 'fake-key-migration-0002'
type World = Awaited<ReturnType<typeof makeAiRecords>>

function profileRef(id: string): string {
  return recordSecretRef('ai', 'llm-profiles', id, 'apiKey')
}

function seedKeyed(world: World, id: string, row: Record<string, unknown>, key: string): void {
  world.keychain.values.set(profileRef(id), key)
  world.seed('llm-profiles', { id, data: { ...row, apiKey: { $secret: profileRef(id), v: 1 } } })
}

async function seeded() {
  const world = await makeAiRecords()
  seedKeyed(world, 'http', FLAT_HTTP, KEY)
  // The same account again (same type, endpoint, headers, key): ONE provider for both.
  seedKeyed(world, 'http-twin', { ...FLAT_HTTP, name: 'twin', model: 'claude-y' }, KEY)
  // Same endpoint, ANOTHER key: its own provider.
  seedKeyed(world, 'http-other', { ...FLAT_HTTP, name: 'other key' }, KEY_TWO)
  world.seed('llm-profiles', { id: 'managed', data: FLAT_MANAGED })
  world.seed('llm-profiles', { id: 'apple', data: FLAT_APPLE })
  world.seed('llm-profiles', {
    id: 'lan',
    data: {
      ...COMMON,
      name: 'lan lm studio',
      kind: 'openai-compatible',
      model: 'qwen3.5-4b',
      baseUrl: 'http://mac.lan:1234/v1',
    },
  })
  return { world, store: ProfileStore.of(world.records) }
}

function rawProfile(world: World, id: string) {
  return world.tables.get('llm-profiles')?.get(id)?.data
}

function rawProviders(world: World) {
  return [...(world.tables.get('llm-providers')?.entries() ?? [])].map(([id, row]) => ({
    id,
    data: row.data,
  }))
}

function byId(profiles: readonly LlmProfile[], id: string): LlmProfile {
  const found = profiles.find((p) => p.id === id)
  if (found === undefined) throw new Error(`no profile ${id}`)
  return found
}

interface Faults {
  readonly failFirstProfilePut?: boolean
  /** Fail the first rewrite of THIS profile id. */
  readonly failPutOf?: string
}

/** The migration bound to the world's records, the way the addon binds it. */
function runnerOver(world: World, faults: Faults = {}) {
  const profiles = world.records.kind(aiRecordKinds['llm-profiles'])
  const providers = world.records.kind(aiRecordKinds['llm-providers'])
  const warnings: string[] = []
  let failures = faults.failFirstProfilePut === true ? 1 : 0
  let failTarget = faults.failPutOf
  const bound = defineAddonMigrations(ADDON_MIGRATIONS, {
    listProfileRows: async () =>
      (await readAllRows(profiles)).map((row) => ({ id: row.id, data: row.data })),
    readProfileKey: async (id) => (await profiles.getResolved(id))?.data.apiKey,
    putProvider: async (id, data) => {
      await providers.put({ id, data: LlmProviderBodySchema.parse(data) })
    },
    putProfile: async (id, data) => {
      if (failTarget === id) {
        failTarget = undefined
        throw new Error('the record store went away')
      }
      if (failures > 0) {
        failures -= 1
        throw new Error('the record store went away')
      }
      await profiles.put({ id, data: LlmProfileBodySchema.parse(data) })
    },
    warn: (message) => {
      warnings.push(message)
    },
  })
  const run = async (): Promise<MigrationOwnerResult> => {
    const entry = bound.find((b) => b.meta.id === PROFILES_TO_PROVIDERS_ID)
    if (entry === undefined) throw new Error('migration not in the catalogue')
    return entry.execute()
  }
  return { run, warnings }
}

describe('migrateProfileBody (pure)', () => {
  it('moves every flat field into providerConfig and leaves the common ones alone', () => {
    const { body, changed } = migrateProfileBody({ ...FLAT_HTTP })
    expect(changed).toBe(true)
    expect(body).not.toHaveProperty('baseUrl')
    expect(body.providerConfig).toEqual({
      baseUrl: FLAT_HTTP.baseUrl,
      extraHeaders: [{ name: 'x-mark', value: MARK }],
    })
    for (const [key, value] of Object.entries(COMMON)) expect(body[key]).toEqual(value)
  })

  it('is idempotent: a migrated body comes back unchanged', () => {
    const once = migrateProfileBody({ ...FLAT_MANAGED }).body
    const twice = migrateProfileBody(once)
    expect(twice.changed).toBe(false)
    expect(twice.body).toBe(once)
  })
})

describe('inferProviderType', () => {
  it.each([
    ['anthropic', {}, 'anthropic'],
    ['openai-compatible', { baseUrl: 'https://api.mistral.ai/v1' }, 'mistral'],
    ['openai-compatible', { baseUrl: 'http://mac.lan:1234/v1' }, 'lmstudio'],
    ['openai-compatible', { baseUrl: 'http://ollama.lan:11434/v1' }, 'ollama'],
    ['openai-compatible', { baseUrl: 'http://host.lan:9000/v1' }, 'openai-compatible'],
    ['managed-local', {}, 'managed-local'],
  ])('%s on %j is %s', (kind, config, expected) => {
    expect(inferProviderType(kind, config)).toBe(expected)
  })
})

describe('ai/2026-12-02-profiles-to-providers', () => {
  it('splits every profile into a provider and a profile, keeping ids and losing nothing', async () => {
    const { world, store } = await seeded()
    await runnerOver(world).run()

    // The ROWS changed shape, not just the read view: no connection field is left on a profile.
    for (const id of ['http', 'http-twin', 'http-other', 'managed', 'apple', 'lan']) {
      const row = rawProfile(world, id)
      for (const gone of [
        'kind',
        'providerConfig',
        'baseUrl',
        'extraHeaders',
        'runtime',
        'appleFoundation',
      ]) {
        expect(row).not.toHaveProperty(gone)
      }
      expect(typeof row?.['providerId']).toBe('string')
    }
    // Same account = ONE provider, another key = another; managed, apple and the LAN server each their own.
    expect(
      rawProviders(world)
        .map((p) => p.data.providerType)
        .sort(),
    ).toEqual(['anthropic', 'anthropic', 'apple-foundation', 'lmstudio', 'managed-local'])
    expect(rawProfile(world, 'http')?.['providerId']).toBe(
      rawProfile(world, 'http-twin')?.['providerId'],
    )
    expect(rawProfile(world, 'http')?.['providerId']).not.toBe(
      rawProfile(world, 'http-other')?.['providerId'],
    )

    const after = await store.list()
    expect(after.map((p) => p.id).sort()).toEqual([
      'apple',
      'http',
      'http-other',
      'http-twin',
      'lan',
      'managed',
    ])
    const http = byId(after, 'http')
    expect(http.kind).toBe('anthropic')
    expect(http.providerConfig).toEqual({
      baseUrl: FLAT_HTTP.baseUrl,
      extraHeaders: [{ name: 'x-mark', value: MARK }],
      apiKey: KEY,
    })
    // The parameters rode over untouched.
    expect(http.systemPrompt).toBe(`be brief ${MARK}`)
    expect(http.retry).toEqual({ enabled: true, maxAttempts: 3 })
    expect(http.topK).toBe(17)
    expect(http.model).toBe('claude-x')
    expect(byId(after, 'http-twin').model).toBe('claude-y')
    expect(byId(after, 'http-other').providerConfig.apiKey).toBe(KEY_TWO)
    expect(byId(after, 'managed').providerConfig).toMatchObject(RUNTIME)
    expect(byId(after, 'apple').providerConfig).toEqual({ nodeId: `mac-${MARK}` })
    expect(byId(after, 'lan').kind).toBe('openai-compatible')
  })

  it('moves each key keychain to keychain: one value per provider, none left on a profile', async () => {
    const { world } = await seeded()
    await runnerOver(world).run()
    // Two accounts, two values - the twin did not add a copy, and no old profile ref is left behind.
    expect([...world.keychain.values.values()].sort()).toEqual([KEY, KEY_TWO])
    for (const key of world.keychain.values.keys()) {
      expect(key).toContain('llm-providers')
    }
    for (const { data } of rawProviders(world)) {
      if (data.apiKey !== undefined) expect(isSecretMarker(data.apiKey)).toBe(true)
    }
    const rows = JSON.stringify([
      ...(world.tables.get('llm-profiles')?.values() ?? []),
      ...(world.tables.get('llm-providers')?.values() ?? []),
    ])
    expect(rows).not.toContain(KEY)
    expect(rows).not.toContain(KEY_TWO)
  })

  it('a second run changes nothing', async () => {
    const { world } = await seeded()
    const { run } = runnerOver(world)
    expect(await run()).toMatchObject({ kind: 'procedure', result: { outcome: 'done' } })
    const rows = JSON.stringify([
      ...(world.tables.get('llm-profiles')?.values() ?? []),
      ...(world.tables.get('llm-providers')?.values() ?? []),
    ])
    expect(await run()).toMatchObject({ kind: 'procedure', result: { outcome: 'already-done' } })
    expect(
      JSON.stringify([
        ...(world.tables.get('llm-profiles')?.values() ?? []),
        ...(world.tables.get('llm-providers')?.values() ?? []),
      ]),
    ).toBe(rows)
  })

  it('a locked keychain leaves the keyed rows as they were, and the next boot finishes the job', async () => {
    const { world, store } = await seeded()
    world.keychain.setLocked(true)
    const locked = await runnerOver(world).run()
    expect(locked).toMatchObject({ kind: 'failed' })
    expect(rawProfile(world, 'http')).toHaveProperty('kind')
    expect(isSecretMarker(rawProfile(world, 'http')?.['apiKey'])).toBe(true)
    world.keychain.setLocked(false)
    await runnerOver(world).run()
    expect(rawProfile(world, 'http')).not.toHaveProperty('kind')
    expect(byId(await store.list(), 'http').providerConfig.apiKey).toBe(KEY)
  })

  it('a profile that fails to rewrite is retried and lands on the SAME provider', async () => {
    const { world, store } = await seeded()
    await runnerOver(world, { failFirstProfilePut: true }).run()
    const half = rawProviders(world).length
    await runnerOver(world).run()
    expect(rawProviders(world)).toHaveLength(half)
    expect(
      (await store.list()).every((p) => rawProfile(world, p.id)?.['providerId'] !== undefined),
    ).toBe(true)
    expect([...world.keychain.values.values()].sort()).toEqual([KEY, KEY_TWO])
  })

  it('a retry that finds only a NON-first member of a group reuses the provider the first one got', async () => {
    const { world, store } = await seeded()
    // 'http' (first of its group) is rewritten; its twin fails, so the retry sees the twin alone.
    await runnerOver(world, { failPutOf: 'http-twin' }).run()
    expect(rawProfile(world, 'http')?.['providerId']).toBeDefined()
    expect(rawProfile(world, 'http-twin')).toHaveProperty('kind')
    await runnerOver(world).run()
    expect(rawProfile(world, 'http-twin')?.['providerId']).toBe(
      rawProfile(world, 'http')?.['providerId'],
    )
    expect(rawProviders(world).filter((p) => p.data.providerType === 'anthropic')).toHaveLength(2)
    expect(rawProviders(world)).toHaveLength(5)
    expect(byId(await store.list(), 'http-twin').providerConfig.apiKey).toBe(KEY)
    expect([...world.keychain.values.values()].sort()).toEqual([KEY, KEY_TWO])
  })

  it('a plaintext key left in providerConfig (pre-keychain) lands in the provider keychain slot', async () => {
    const world = await makeAiRecords()
    world.seed('llm-profiles', {
      id: 'raw',
      data: {
        ...COMMON,
        name: 'raw key',
        kind: 'anthropic',
        model: 'claude-x',
        providerConfig: { baseUrl: `https://gw.example.com/${MARK}`, apiKey: KEY },
      },
    })
    await runnerOver(world).run()
    const [provider] = rawProviders(world)
    expect(isSecretMarker(provider?.data.apiKey)).toBe(true)
    expect(JSON.stringify(rawProfile(world, 'raw'))).not.toContain(KEY)
    expect(JSON.stringify(provider)).not.toContain(KEY)
    expect([...world.keychain.values.values()]).toEqual([KEY])
    expect((await ProfileStore.of(world.records).getById('raw'))?.providerConfig.apiKey).toBe(KEY)
  })

  it('a disabled profile stays disabled and a default selection still points at it', async () => {
    const world = await makeAiRecords()
    seedKeyed(world, 'off', { ...FLAT_HTTP, enabled: false }, KEY)
    world.seed('llm-defaults', {
      id: 'purpose:vision',
      data: { selector: { purpose: 'vision' }, profileId: 'off' },
    })
    const defaultsBefore = JSON.stringify(world.tables.get('llm-defaults')?.get('purpose:vision'))
    await runnerOver(world).run()
    expect(rawProfile(world, 'off')?.['enabled']).toBe(false)
    expect(rawProfile(world, 'off')?.['systemPrompt']).toBe(`be brief ${MARK}`)
    expect(JSON.stringify(world.tables.get('llm-defaults')?.get('purpose:vision'))).toBe(
      defaultsBefore,
    )
  })
})
