/** What a person is told BEFORE any text is sent, and what the administrator is told (planning#1520). */
import { AI_ASSIST_POLICY_DEFAULTS, type CapCaller } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { aiRecordKinds } from '../record-kinds.js'
import {
  ALICE,
  CLOUD_PROFILE,
  LOCAL_PROFILE,
  makeAssistWorld,
  P,
  writeOf,
} from './support/assist-world.js'

const LIMITS = { contextTokens: null, maxInputChars: 6000, maxOutputChars: 4000, maxBatch: 20 }
const CAPABILITIES = { structured: 'validated', incremental: false, offline: false }

describe('ai-assist getAvailability', () => {
  it('a local model: available, with where the text goes and the limits', async () => {
    const w = await makeAssistWorld()
    expect(await w.provider.getAvailability({ caller: ALICE })).toEqual({
      state: 'available',
      reach: 'hub-local',
      limits: LIMITS,
      capabilities: CAPABILITIES,
      languages: null,
      // What it says is `chat-route.spec.ts`.
      chat: expect.objectContaining({ maxTurns: 40, images: null, tools: [] }),
    })
    expect(w.calls).toHaveLength(0)
  })

  it('an online service is offered only with the switch on, and says so', async () => {
    const off = await makeAssistWorld({ profile: CLOUD_PROFILE })
    expect(await off.provider.getAvailability({ caller: ALICE })).toEqual({
      state: 'unavailable',
      reason: 'hub-not-configured',
    })
    const on = await makeAssistWorld({ profile: CLOUD_PROFILE, online: true })
    expect(await on.provider.getAvailability({ caller: ALICE })).toMatchObject({
      state: 'available',
      reach: 'hub-cloud',
    })
  })

  it('no profile chosen, a profile that is gone, a profile switched off: not configured', async () => {
    const none = await makeAssistWorld({ profile: null })
    const gone = await makeAssistWorld({ policy: { automatic: { chat: ['ai:deleted'] } } })
    const off = await makeAssistWorld({ profile: { ...LOCAL_PROFILE, enabled: false } })
    for (const w of [none, gone, off]) {
      expect(await w.provider.getAvailability({ caller: ALICE })).toEqual({
        state: 'unavailable',
        reason: 'hub-not-configured',
      })
    }
  })

  it('a hub that was never configured serves the defaults: nothing', async () => {
    const w = await makeAssistWorld({ profile: null })
    await w.world.records.kind(aiRecordKinds['assist-policy']).delete('policy')
    expect(await w.policy.read()).toEqual({
      ...AI_ASSIST_POLICY_DEFAULTS,
      onlineConsents: {},
      fingerprintSalt: null,
    })
    expect(await w.provider.getAvailability({ caller: ALICE })).toMatchObject({
      reason: 'hub-not-configured',
    })
  })

  it('a read that fails is unknown, never "not configured"', async () => {
    const w = await makeAssistWorld({ failPolicyRead: () => true })
    expect(await w.provider.getAvailability({ caller: ALICE })).toEqual({ state: 'unknown' })
    expect(w.logs.some((entry) => entry.level === 'warn')).toBe(true)
  })

  it('a stored policy that does not parse is unknown too', async () => {
    const w = await makeAssistWorld()
    w.world.seed('assist-policy', { id: 'policy', data: { automatic: { chat: 'ai:p' } } })
    expect(await w.provider.getAvailability({ caller: ALICE })).toEqual({ state: 'unknown' })
  })

  it('who is not permitted is told so as a value, before anything is read', async () => {
    const w = await makeAssistWorld({ failPolicyRead: () => true })
    const refused: CapCaller[] = [
      { userId: 'dave', isAdmin: false, features: [] },
      { userId: 'dave', isAdmin: false, features: ['calendars.view'] },
      // A token: not an administrator and not a person with features.
      { userId: 'token', isAdmin: false },
      // A device credential of a person who holds the feature.
      { userId: 'alice', isAdmin: false, features: ['ai.assist'], deviceBinding: 12 },
    ]
    for (const caller of refused) {
      expect(await w.provider.getAvailability({ caller })).toEqual({
        state: 'unavailable',
        reason: 'hub-not-permitted',
      })
    }
    const ok = await makeAssistWorld()
    expect(
      await ok.provider.getAvailability({ caller: { userId: 'root', isAdmin: true } }),
    ).toMatchObject({ state: 'available' })
  })

  it('a model that declares its languages and its context says so', async () => {
    const w = await makeAssistWorld({
      profile: {
        id: 'p',
        kind: 'apple-foundation',
        providerType: 'apple-foundation',
        baseUrl: undefined,
        model: 'apple-system',
        providerConfig: { nodeId: 'mac' },
      },
      appleNodes: {
        get: () => ({
          state: 'available',
          osVersion: '26.0',
          contextSize: 4096,
          languages: ['en', 'de-DE', 'not a tag'],
          imageInput: false,
        }),
      },
    })
    expect(await w.provider.getAvailability({ caller: ALICE })).toMatchObject({
      state: 'available',
      reach: 'hub-local',
      languages: ['en', 'de-DE'],
      limits: { contextTokens: 4096 },
    })
  })
})

describe('ai-assist policy', () => {
  it('the verdict says where text would go and why people are not served', async () => {
    const ollama = {
      providerType: 'ollama',
      address: 'http://ollama.lan:11434/v1',
      fingerprint: expect.any(String),
    }
    const local = await makeAssistWorld()
    expect((await local.provider.getPolicy({})).verdict).toEqual({
      profiles: [
        {
          model: P,
          reach: 'hub-local',
          destination: ollama,
          onlinePermitted: false,
          blockedBy: null,
        },
      ],
      servedToPeople: true,
    })
    const cloud = await makeAssistWorld({ profile: CLOUD_PROFILE })
    expect((await cloud.provider.getPolicy({})).verdict).toEqual({
      profiles: [
        {
          model: P,
          reach: 'hub-cloud',
          destination: {
            providerType: 'openai-compatible',
            address: 'https://llm.example.com/v1',
            fingerprint: expect.any(String),
          },
          onlinePermitted: false,
          blockedBy: 'cloud-not-allowed',
        },
      ],
      servedToPeople: false,
    })
    const off = await makeAssistWorld({ profile: { ...LOCAL_PROFILE, enabled: false } })
    expect((await off.provider.getPolicy({})).verdict).toMatchObject({
      profiles: [{ destination: ollama, blockedBy: 'profile-disabled' }],
      servedToPeople: false,
    })
    const mute = await makeAssistWorld({ profile: { ...LOCAL_PROFILE, abilities: [] } })
    expect((await mute.provider.getPolicy({})).verdict).toMatchObject({
      profiles: [{ blockedBy: 'ability-off' }],
      servedToPeople: false,
    })
    const gone = await makeAssistWorld({
      profile: null,
      policy: { automatic: { chat: ['ai:gone'] } },
    })
    expect((await gone.provider.getPolicy({})).verdict).toEqual({
      profiles: [
        {
          model: 'ai:gone',
          reach: null,
          destination: null,
          onlinePermitted: false,
          blockedBy: 'profile-missing',
        },
      ],
      servedToPeople: false,
    })
  })

  it('a saved policy is the one served', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await w.provider.setPolicy(writeOf(await w.provider.getPolicy({}), { maxInputChars: 500 }))
    expect(await w.provider.getPolicy({})).toMatchObject({
      policy: { maxInputChars: 500, automatic: { chat: [P] } },
      verdict: { servedToPeople: true, profiles: [{ model: P, onlinePermitted: true }] },
    })
    expect(await w.provider.getAvailability({ caller: ALICE })).toMatchObject({
      limits: { maxInputChars: 500 },
    })
  })
})
