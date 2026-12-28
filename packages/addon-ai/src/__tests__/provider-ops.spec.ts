/**
 * planning#880 - the provider methods of the llm cap: save (mint, validate, refuse a type change),
 * the model listing (live with defaults, catalog fallback only when the endpoint is unreachable,
 * a refused key never masked) and the connection test (the listing without the fallback).
 */
import type { LlmGenerateResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { LlmClient } from '../client/llm-client.js'
import { DefaultsStore } from '../defaults-store.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import { NO_ACCOUNTS } from './support/accounts.js'
import { makeAiRecords } from './support/fake-records.js'
import { QUIET_WATCH } from './support/quiet-watch.js'

const OK: LlmGenerateResult = {
  ok: true,
  text: 'ok',
  model: 'm',
  usage: { inputTokens: 1, outputTokens: 1 },
  truncated: false,
  latencyMs: 1,
}
const client: LlmClient = {
  supports: () => true,
  generate: async () => OK,
  openStream: async () => ({ kind: 'unsupported' }),
}

type Answer = 'live' | 'down' | 'refused'

async function setup(answer: Answer) {
  const world = await makeAiRecords()
  const store = ProfileStore.of(world.records)
  const listModelsFetch: typeof fetch = async () => {
    if (answer === 'down') throw new TypeError('fetch failed')
    if (answer === 'refused') return new Response('no', { status: 401 })
    return new Response(JSON.stringify({ data: [{ id: 'qwen3.5-4b' }, { id: 'llama-3.2-3b' }] }), {
      status: 200,
    })
  }
  const { provider } = buildLlmProvider({
    accounts: NO_ACCOUNTS,
    watch: QUIET_WATCH,
    store,
    defaults: DefaultsStore.of(world.records),
    client,
    usage: { record: async () => {}, rollup: async () => [] },
    listModelsFetch,
  })
  return { provider }
}

const LAN = {
  addonId: 'ai',
  providerType: 'lmstudio',
  name: 'LAN',
  providerConfig: { baseUrl: 'http://mac.lan:1234/v1' },
}

describe('saveProvider', () => {
  it('mints an id, and a save with that id edits the same provider', async () => {
    const { provider } = await setup('live')
    const created = await provider.saveProvider(LAN)
    expect(created.id).toMatch(/^prov-/)
    const edited = await provider.saveProvider({ ...LAN, id: created.id, name: 'LAN renamed' })
    expect(edited.id).toBe(created.id)
    expect((await provider.listProviders({})).map((p) => p.name)).toEqual(['LAN renamed'])
  })

  it('refuses a type it does not serve and a type change on a saved provider', async () => {
    const { provider } = await setup('live')
    await expect(provider.saveProvider({ ...LAN, providerType: 'nope' })).rejects.toThrow(
      /serves no type/,
    )
    const created = await provider.saveProvider(LAN)
    await expect(
      provider.saveProvider({ ...LAN, id: created.id, providerType: 'ollama' }),
    ).rejects.toThrow(/type cannot change/)
  })

  it('refuses a connection the type cannot use, naming the provider', async () => {
    const { provider } = await setup('live')
    await expect(provider.saveProvider({ ...LAN, providerConfig: {} })).rejects.toThrow(/LAN/)
  })
})

describe('listModels', () => {
  it('a live listing carries the starting defaults of each model, marked live', async () => {
    const { provider } = await setup('live')
    const result = await provider.listModels({
      addonId: 'ai',
      providerType: 'lmstudio',
      connection: { baseUrl: 'http://mac.lan:1234/v1' },
    })
    if (!result.ok) throw new Error(result.message)
    expect(result.source).toBe('live')
    const byId = new Map(result.models.map((m) => [m.id, m]))
    expect(byId.get('qwen3.5-4b')?.defaults).toMatchObject({ reasoningEffort: 'off' })
    expect(byId.get('llama-3.2-3b')?.defaults).toBeUndefined()
  })

  it('an unreachable endpoint answers the catalog fallback, marked as such', async () => {
    const { provider } = await setup('down')
    const result = await provider.listModels({
      addonId: 'ai',
      providerType: 'anthropic',
      connection: { apiKey: 'fake-key-ops-0001' },
    })
    if (!result.ok) throw new Error(result.message)
    expect(result.source).toBe('catalog')
    expect(result.models.length).toBeGreaterThan(0)
    expect(JSON.stringify(result)).not.toContain('fake-key-ops-0001')
  })

  it('a refused key is reported, not hidden behind the fallback list', async () => {
    const { provider } = await setup('refused')
    const result = await provider.listModels({
      addonId: 'ai',
      providerType: 'anthropic',
      connection: { apiKey: 'fake-key-ops-0002' },
    })
    expect(result).toMatchObject({ ok: false, code: 'auth' })
  })
})

describe('testProvider', () => {
  it('the same unreachable endpoint FAILS the test instead of answering the fallback', async () => {
    const { provider } = await setup('down')
    const saved = await provider.saveProvider({
      addonId: 'ai',
      providerType: 'anthropic',
      name: 'Cloud',
      providerConfig: { apiKey: 'fake-key-ops-0003' },
    })
    const result = await provider.testProvider({ addonId: 'ai', providerId: saved.id })
    expect(result).toMatchObject({ ok: false, code: 'network' })
  })

  it('answers the models of a reachable provider, and names a provider that is gone', async () => {
    const { provider } = await setup('live')
    const saved = await provider.saveProvider(LAN)
    const live = await provider.testProvider({ addonId: 'ai', providerId: saved.id })
    expect(live).toMatchObject({ ok: true, source: 'live' })
    expect(await provider.testProvider({ addonId: 'ai', providerId: 'ghost' })).toMatchObject({
      ok: false,
      code: 'invalid',
    })
  })
})
