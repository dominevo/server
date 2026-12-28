/**
 * D878 / D879 - an LLM provider's apiKey lives in the keychain, never in the row:
 * the `llm-providers` kind marks it `.meta({ secret: true })` and the records
 * facade does the rest (planning#880 moved the key from the profile to the
 * provider). Every key below is fabricated.
 */
import {
  isSecretMarker,
  type LlmGenerateResult,
  type LlmProfile,
  recordSecretRef,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { LlmClient } from '../client/llm-client.js'
import { DefaultsStore } from '../defaults-store.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import { ProviderKeyStorageUnavailableError } from '../provider-store.js'
import { aiRecordKinds } from '../record-kinds.js'
import { REDACTED_MARKER } from '../secrets.js'
import type { UsageFilter, UsageRecorder, UsageRowInput } from '../usage/usage-port.js'
import { NO_ACCOUNTS } from './support/accounts.js'
import { type FakeRecords, makeAiRecords } from './support/fake-records.js'
import { makeProfile, TEXT_ONLY } from './support/profile.js'
import { profileDraftOf, putProfile } from './support/put-profile.js'
import { QUIET_WATCH } from './support/quiet-watch.js'

const KEY = 'fake-key-0001'

function profile(id: string, overrides: Record<string, unknown> = {}): LlmProfile {
  return makeProfile({ id, name: id, ...overrides })
}

async function setup() {
  const world = await makeAiRecords()
  return { world, keychain: world.keychain, store: ProfileStore.of(world.records) }
}

function rawProvider(world: FakeRecords, id: string) {
  return world.tables.get('llm-providers')?.get(id)?.data
}

describe('the kinds mark the apiKey as a secret field', () => {
  it('declares the apiKey and the header values as secret paths of a provider, and no engine TTL on a kind with secrets', () => {
    const decl = aiRecordKinds['llm-providers'].declaration
    expect(decl.secretPaths).toEqual(['apiKey', 'extraHeaders[].value'])
    expect(decl.retention).toEqual({
      none: expect.any(String),
    })
  })
})

describe('ProviderStore keeps the apiKey in the keychain', () => {
  it('writes a marker to the row and the value to the keychain', async () => {
    const { world, keychain, store } = await setup()
    await putProfile(store, profile('a', { apiKey: KEY }))
    const data = rawProvider(world, 'prov-a')
    expect(isSecretMarker(data?.['apiKey'])).toBe(true)
    expect(JSON.stringify(data)).not.toContain(KEY)
    expect(JSON.stringify(data?.['providerConfig'])).not.toContain(KEY)
    expect([...keychain.values.values()]).toEqual([KEY])
    // the ref is bound to the PROVIDER row, never to a profile
    expect([...keychain.values.keys()]).toEqual([
      recordSecretRef('ai', 'llm-providers', 'prov-a', 'apiKey'),
    ])
    // the profile row holds no key at all
    expect(JSON.stringify(world.tables.get('llm-profiles')?.get('a')?.data)).not.toContain(KEY)
  })

  it('a locked keychain refuses the save; nothing is written as plaintext', async () => {
    const { world, keychain, store } = await setup()
    keychain.setLocked(true)
    await expect(putProfile(store, profile('a', { apiKey: KEY }))).rejects.toBeInstanceOf(
      ProviderKeyStorageUnavailableError,
    )
    expect(world.tables.get('llm-providers')?.get('prov-a')).toBeUndefined()
    expect(keychain.values.size).toBe(0)
  })

  it('deleting the provider removes its key from the keychain', async () => {
    const { keychain, store } = await setup()
    await putProfile(store, profile('a', { apiKey: KEY }))
    await store.providers.delete('prov-a')
    expect(keychain.values.size).toBe(0)
  })

  it('keepStoredKey leaves the stored marker alone', async () => {
    const { world, keychain, store } = await setup()
    await putProfile(store, profile('a', { apiKey: KEY }))
    keychain.setLocked(true)
    await store.providers.upsert(
      {
        id: 'prov-a',
        providerType: 'ollama',
        name: 'renamed',
        providerConfig: { baseUrl: 'http://ollama.lan:11434/v1' },
      },
      { keepStoredKey: true },
    )
    keychain.setLocked(false)
    expect(isSecretMarker(rawProvider(world, 'prov-a')?.['apiKey'])).toBe(true)
    expect(rawProvider(world, 'prov-a')?.['name']).toBe('renamed')
    expect((await store.getById('a'))?.providerConfig.apiKey).toBe(KEY)
  })

  it('without keepStoredKey, a save that carries no key clears the stored one', async () => {
    const { world, store } = await setup()
    await putProfile(store, profile('a', { apiKey: KEY }))
    await putProfile(store, profile('a', { name: 'renamed' }))
    expect(rawProvider(world, 'prov-a')?.['apiKey']).toBeUndefined()
  })

  it('two profiles on one provider share its ONE key', async () => {
    const { keychain, store } = await setup()
    await putProfile(store, profile('a', { apiKey: KEY }))
    // a second profile on the same provider (no second keychain value)
    await store.upsert({ ...profileDraftOf(profile('b')), providerId: 'prov-a' })
    expect((await store.getById('b'))?.providerConfig.apiKey).toBe(KEY)
    expect(keychain.values.size).toBe(1)
  })
})

describe('adopted rows (the adoption wrote the marker, the operator imported the value)', () => {
  async function seedProvider(world: FakeRecords, withValue: boolean) {
    const ref = recordSecretRef('ai', 'llm-providers', 'prov-legacy', 'apiKey')
    if (withValue) world.keychain.values.set(ref, KEY)
    world.seed('llm-providers', {
      id: 'prov-legacy',
      data: {
        providerType: 'ollama',
        name: 'legacy',
        providerConfig: { baseUrl: 'http://ollama.lan:11434/v1' },
        apiKey: { $secret: ref, v: 1 },
      },
    })
    world.seed('llm-profiles', {
      id: 'legacy',
      data: {
        name: 'legacy',
        addonId: 'ai',
        model: 'm',
        abilities: TEXT_ONLY,
        providerId: 'prov-legacy',
      },
    })
  }

  it('serves a key the adoption left bound to the record ref', async () => {
    const { world, store } = await setup()
    await seedProvider(world, true)
    expect((await store.getById('legacy'))?.providerConfig.apiKey).toBe(KEY)
  })

  it('a marker whose value was never imported is a LOCK, never an empty key', async () => {
    const { world, store } = await setup()
    await seedProvider(world, false)
    expect((await store.getById('legacy'))?.providerConfig.apiKey).toBeUndefined()
    expect(store.lockedReason('legacy')).not.toBeNull()
  })
})

class NoUsage implements UsageRecorder {
  async record(_row: UsageRowInput): Promise<void> {}
  async rollup(_filter: UsageFilter): Promise<never[]> {
    return []
  }
}

function providerOver(store: ProfileStore, world: FakeRecords) {
  const calls: string[] = []
  const ok: LlmGenerateResult = {
    ok: true,
    text: 'answer',
    model: 'm',
    usage: { inputTokens: 1, outputTokens: 1 },
    truncated: false,
    latencyMs: 1,
  }
  const client: LlmClient = {
    supports: () => true,
    generate: async (request) => {
      calls.push(String(request.profile.providerConfig.apiKey ?? '<none>'))
      return ok
    },
    openStream: async () => ({ kind: 'unsupported' }),
  }
  const { provider, profiles } = buildLlmProvider({
    accounts: NO_ACCOUNTS,
    watch: QUIET_WATCH,
    store,
    defaults: DefaultsStore.of(world.records),
    client,
    usage: new NoUsage(),
  })
  return { provider, profiles, calls }
}

describe('the provider over a keychain-backed store', () => {
  it('sends the resolved key to the client', async () => {
    const { world, store } = await setup()
    await putProfile(store, profile('a', { apiKey: KEY }))
    const { provider, calls } = providerOver(store, world)
    const result = await provider.generate({ consumer: 'c', profileId: 'a', prompt: 'q' })
    expect(result.ok).toBe(true)
    expect(calls).toEqual([KEY])
  })

  it('a locked keychain is an explicit failure and the call never leaves', async () => {
    const { world, keychain, store } = await setup()
    await putProfile(store, profile('a', { apiKey: KEY }))
    keychain.setLocked(true)
    const { provider, calls } = providerOver(store, world)
    const result = await provider.generate({ consumer: 'c', profileId: 'a', prompt: 'q' })
    expect(result).toMatchObject({ ok: false, code: 'unavailable' })
    expect(calls).toEqual([])
    expect(JSON.stringify(result)).not.toContain(KEY)
  })

  it('a redacted saveProvider over an unreadable key keeps the stored key', async () => {
    const { world, keychain, store } = await setup()
    const { provider } = providerOver(store, world)
    await putProfile(store, profile('a', { apiKey: KEY }))
    keychain.setLocked(true)
    await store.list()
    await provider.saveProvider({
      addonId: 'ai',
      id: 'prov-a',
      providerType: 'ollama',
      name: 'x',
      providerConfig: { baseUrl: 'http://ollama.lan:11434/v1', apiKey: REDACTED_MARKER },
    })
    keychain.setLocked(false)
    expect((await store.getById('a'))?.providerConfig.apiKey).toBe(KEY)
  })

  it('a REDACTED value on saveProvider keeps the existing secret (readable keychain)', async () => {
    const { world, store } = await setup()
    const { provider } = providerOver(store, world)
    await putProfile(store, profile('a', { apiKey: KEY }))
    await provider.saveProvider({
      addonId: 'ai',
      id: 'prov-a',
      providerType: 'ollama',
      name: 'y',
      providerConfig: { baseUrl: 'http://ollama.lan:11434/v1', apiKey: REDACTED_MARKER },
    })
    expect((await store.getById('a'))?.providerConfig.apiKey).toBe(KEY)
  })

  it('listProviders never returns the key, and says one is set', async () => {
    const { world, store } = await setup()
    const { provider } = providerOver(store, world)
    await putProfile(store, profile('a', { apiKey: KEY }))
    const listed = await provider.listProviders({})
    expect(JSON.stringify(listed)).not.toContain(KEY)
    expect(listed).toEqual([
      expect.objectContaining({ id: 'prov-a', hasKey: true, providerType: 'ollama' }),
    ])
  })

  it('deleteProvider refuses a provider a profile still uses, naming the profile', async () => {
    const { world, store } = await setup()
    const { provider } = providerOver(store, world)
    await putProfile(store, profile('a', { apiKey: KEY }))
    await expect(provider.deleteProvider({ addonId: 'ai', id: 'prov-a' })).rejects.toThrow(/a/)
    await store.delete('a')
    await provider.deleteProvider({ addonId: 'ai', id: 'prov-a' })
    expect(await provider.listProviders({})).toEqual([])
  })
})
