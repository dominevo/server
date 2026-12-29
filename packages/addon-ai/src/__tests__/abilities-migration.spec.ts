/**
 * The rows of before abilities and Automatic become rows of today at a start (planning#1665): what
 * people were served with stays what they are served with, and nothing online is allowed that an
 * administrator had not allowed.
 */
import { type AiAbilityState, abilityIsOn } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { abilitiesForSave } from '../abilities/derive.js'
import { migrateToAbilities } from '../abilities/migrate.js'
import { AssistPolicyStore } from '../assist/policy-store.js'
import { ProfileStore } from '../profile-store.js'
import { type FakeRecords, makeAiRecords } from './support/fake-records.js'
import { createTestLogger } from './support/logger.js'
import { SEES, TEXT_ONLY } from './support/profile.js'

const BASE = 'http://llm.lan:1234/v1'
const CATALOG = [{ id: 'sees', abilities: ['chat', 'pictures'] }]
const CONSENT = {
  providerType: 'openai-compatible',
  address: 'https://llm.example.com/v1',
  fingerprint: 'f'.repeat(64),
}
const OLD = {
  profileId: 'x',
  allowCloud: false,
  cloudConsent: null,
  runsPerMinute: 9,
  concurrentPerPerson: 2,
  dailyTokensPerPerson: 50_000,
  maxInputChars: 7000,
  maxOutputChars: 3000,
  maxBatch: 11,
  fingerprintSalt: 'MARKED-SALT',
}

async function hub(policy: Record<string, unknown> | null) {
  const world = await makeAiRecords()
  const { logger } = createTestLogger()
  if (policy !== null) world.seed('assist-policy', { id: 'policy', data: policy })
  return {
    world,
    policy: AssistPolicyStore.of(world.records, logger),
    start: () => migrateToAbilities({ records: world.records, logger, catalog: CATALOG }),
  }
}
const rowOf = (world: FakeRecords, kind: string, id: string) => world.tables.get(kind)?.get(id)

describe('the policy', () => {
  it('the profile people had is the one entry of the chat list, named with its addon, and does in the home what it did', async () => {
    const h = await hub(OLD)
    await h.start()
    expect(await h.policy.read()).toEqual({
      automatic: { chat: ['ai:x'] },
      features: { 'ai:x': ['home-questions', 'home-changes'] },
      onlineConsents: {},
      runsPerMinute: 9,
      concurrentPerPerson: 2,
      // A number an administrator stored stays, although a new hub has none.
      dailyTokensPerPerson: 50_000,
      maxInputChars: 7000,
      maxOutputChars: 3000,
      maxBatch: 11,
      // Marked: another salt would make every permission and every person's yes a new one.
      fingerprintSalt: 'MARKED-SALT',
    })
    expect(Object.keys(rowOf(h.world, 'assist-policy', 'policy')?.data ?? {})).not.toEqual(
      expect.arrayContaining(['profileId']),
    )
  })

  it.each([
    ['allowed for a destination', { allowCloud: true, cloudConsent: CONSENT }, { 'ai:x': CONSENT }],
    ['switched on with no destination', { allowCloud: true, cloudConsent: null }, {}],
    ['switched off, with one left over', { allowCloud: false, cloudConsent: CONSENT }, {}],
    ['switched on for an unreadable one', { allowCloud: true, cloudConsent: { a: 1 } }, {}],
  ])('online %s', async (_name, old, expected) => {
    const h = await hub({ ...OLD, ...old })
    await h.start()
    const read = await h.policy.read()
    expect(read.onlineConsents).toEqual(expected)
    expect(read.automatic).toEqual({ chat: ['ai:x'] })
  })

  it('no profile chosen: an empty list, and nothing for anybody', async () => {
    const h = await hub({ ...OLD, profileId: null })
    await h.start()
    expect(await h.policy.read()).toMatchObject({ automatic: { chat: [] }, features: {} })
  })

  it('a second start changes nothing, and neither does one on a row of today', async () => {
    const h = await hub({ ...OLD, allowCloud: true, cloudConsent: CONSENT })
    await h.start()
    const changed = await h.policy.update(async (row) => ({
      ...row,
      automatic: { chat: ['ai:y', 'ai:x'] },
    }))
    const rev = rowOf(h.world, 'assist-policy', 'policy')?.rev
    await h.start()
    expect(rowOf(h.world, 'assist-policy', 'policy')?.rev).toBe(rev)
    expect(await h.policy.read()).toEqual(changed)
  })

  it('a hub without a policy gets none', async () => {
    const h = await hub(null)
    await h.start()
    expect(h.world.tables.get('assist-policy')?.size ?? 0).toBe(0)
  })
})

describe('the words of the policy are open', () => {
  it('a list and a feature this build does not know are read, kept by a write, and do nothing', async () => {
    const { profileId: _p, allowCloud: _a, cloudConsent: _c, ...bounds } = OLD
    const h = await hub({
      ...bounds,
      automatic: { chat: ['ai:x'], 'sing-along': ['other-addon:some:thing'] },
      features: { 'ai:x': ['juggle'] },
      onlineConsents: {},
    })
    await h.start()
    await h.policy.update(async (row) => ({ ...row, maxBatch: 3 }))
    expect(await h.policy.read()).toMatchObject({
      maxBatch: 3,
      automatic: { chat: ['ai:x'], 'sing-along': ['other-addon:some:thing'] },
      features: { 'ai:x': ['juggle'] },
    })
  })
})

describe('the profiles', () => {
  const off = (origin: 'server' | 'table'): readonly AiAbilityState[] => [
    ...TEXT_ONLY,
    { ability: 'pictures', origin, on: false, test: null },
  ]
  /** One stored profile of before, on a provider of `providerType`. */
  async function profileOf(providerType: string, model: string, supportsVision: boolean) {
    const h = await hub(null)
    const providerConfig = providerType === 'managed-local' ? { nodeId: 'hub' } : { baseUrl: BASE }
    h.world.seed('llm-providers', { id: 'prov', data: { providerType, name: 'P', providerConfig } })
    const old = { name: 'Desk', addonId: 'ai', model, providerId: 'prov', temperature: 0.42 }
    h.world.seed('llm-profiles', { id: 'x', data: { ...old, supportsVision } })
    return h
  }
  const abilitiesOf = async ({ world }: Awaited<ReturnType<typeof hub>>) =>
    (await ProfileStore.of(world.records).getById('x'))?.abilities

  it.each([
    ['switched on', 'lmstudio', 'm', true, SEES],
    [
      'switched off, where the table says it sees',
      'mistral',
      'pixtral-large-latest',
      false,
      off('table'),
    ],
    [
      'switched off, where the table says it does not',
      'mistral',
      'magistral-medium-latest',
      false,
      off('server'),
    ],
    [
      'switched off, where the table says nothing of a service online',
      'mistral',
      'm',
      false,
      off('server'),
    ],
    ['switched off, where its server may say it sees', 'ollama', 'm', false, off('server')],
    ['switched off, on a runtime of a node', 'managed-local', 'sees', false, off('table')],
  ] as const)('one %s', async (_name, type, model, supportsVision, abilities) => {
    const h = await profileOf(type, model, supportsVision)
    await h.start()
    const [profile] = await ProfileStore.of(h.world.records).list()
    expect(profile).toMatchObject({ id: 'x', temperature: 0.42 })
    expect(profile?.abilities).toEqual(abilities)
    expect(rowOf(h.world, 'llm-profiles', 'x')?.data).not.toHaveProperty('supportsVision')
    const rev = rowOf(h.world, 'llm-profiles', 'x')?.rev
    await h.start()
    expect(rowOf(h.world, 'llm-profiles', 'x')?.rev).toBe(rev)
  })

  it.each([
    ['ollama', 'm', 'server'],
    ['mistral', 'm', 'server'],
    ['mistral', 'magistral-medium-latest', 'server'],
    ['mistral', 'pixtral-large-latest', 'table'],
    ['anthropic', 'm', 'server'],
  ] as const)('one switched off stays off at the next save: %s %s, seen by the %s', async (type, model, origin) => {
    const h = await profileOf(type, model, false)
    await h.start()
    const before = await ProfileStore.of(h.world.records).getById('x')
    if (before === null) throw new Error('not stored')
    const saved = abilitiesForSave({
      before,
      model,
      providerId: 'prov',
      pictures: { origin, sees: true },
      answers: origin,
    })
    expect(saved).toEqual(await abilitiesOf(h))
    expect(abilityIsOn(saved, 'pictures')).toBe(false)
  })
})
