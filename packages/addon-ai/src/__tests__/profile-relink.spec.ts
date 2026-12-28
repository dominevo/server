/**
 * A profile row written before providers existed names none, and is not served (planning#1565). At
 * the start it is linked to the provider that is the SAME connection, only when exactly one is
 * and no secret is involved.
 */
import { describe, expect, it } from 'vitest'
import { ProfileStore } from '../profile-store.js'
import { type FakeRecords, makeAiRecords } from './support/fake-records.js'
import { createTestLogger } from './support/logger.js'
import { TEXT_ONLY } from './support/profile.js'

const CONFIG = { baseUrl: 'http://llm.lan:1234/v1' }

async function world(legacy: Record<string, unknown> = {}) {
  const fake: FakeRecords = await makeAiRecords()
  const log = createTestLogger()
  const store = ProfileStore.of(fake.records, log.logger)
  fake.seed('llm-profiles', {
    id: 'old',
    data: {
      name: 'Old one',
      addonId: 'ai',
      kind: 'openai-compatible',
      model: 'm',
      abilities: TEXT_ONLY,
      timeoutMs: 60_000,
      providerConfig: CONFIG,
      ...legacy,
    },
  })
  const provider = (id: string, config: Record<string, unknown> = CONFIG) =>
    store.providers.upsert({ id, providerType: 'lmstudio', name: id, providerConfig: config })
  return { store, provider, log, keychain: fake.keychain }
}

describe('relinkOrphans', () => {
  it('links the row to the one provider with the same connection; a second pass does nothing', async () => {
    const { store, provider } = await world()
    await provider('same')
    await provider('other', { baseUrl: 'http://elsewhere.lan:1234/v1' })
    expect(await store.getById('old')).toBeNull()
    await store.relinkOrphans()
    expect(await store.getById('old')).toMatchObject({ providerId: 'same', model: 'm' })
    const rev = (await store.rows()).map((r) => r.rev)
    await store.relinkOrphans()
    expect((await store.rows()).map((r) => r.rev)).toEqual(rev)
  })

  it.each([
    ['no provider is the same connection', async () => {}],
    [
      'two are',
      async (p: (id: string) => Promise<void>) => {
        await p('one')
        await p('two')
      },
    ],
  ])('leaves it when %s, and says so', async (_name, prepare) => {
    const { store, provider, log } = await world()
    await prepare(provider)
    await store.relinkOrphans()
    expect(await store.getById('old')).toBeNull()
    expect(log.entries.some((e) => e.message.includes('not repaired'))).toBe(true)
  })

  it('leaves it when the provider or the row carries a secret: whose key it was is not known', async () => {
    const keyed = await world()
    await keyed.provider('same', { ...CONFIG, apiKey: 'made-up' })
    await keyed.store.relinkOrphans()
    expect(await keyed.store.getById('old')).toBeNull()

    // A key the keychain cannot serve is not in the connection that is compared: still a key.
    const locked = await world()
    await locked.provider('same', { ...CONFIG, apiKey: 'made-up' })
    locked.keychain.setLocked(true)
    await locked.store.relinkOrphans()
    locked.keychain.setLocked(false)
    expect(await locked.store.getById('old')).toBeNull()

    const own = await world({ apiKey: { $secret: 'records/ai/llm-profiles/old/apiKey' } })
    await own.provider('same')
    await own.store.relinkOrphans()
    expect(await own.store.getById('old')).toBeNull()
  })
})
