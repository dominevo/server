/**
 * The administrator's permission for an online service is a permission for ONE destination
 * (planning#1520): the profile, its provider type and the address it dials. It never follows the
 * profile to an address nobody allowed.
 */
import type { AiAssistPolicyWriteResult, LlmProfile } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { aiRecordKinds } from '../record-kinds.js'
import {
  ALICE,
  type AssistWorld,
  CLOUD_PROFILE,
  LOCAL_PROFILE,
  makeAssistWorld,
  requestId,
} from './support/assist-world.js'

const OTHER_CLOUD = { id: 'p', baseUrl: 'https://other.example.net/v1' } as const
const NOT_SERVED = { status: 'unavailable', reason: 'hub-not-configured' } as const

function gen() {
  return {
    requestId: requestId(),
    acceptedReach: 'hub-cloud' as const,
    prompt: 'Make this friendlier: see you at nine.',
    languages: ['en'],
    caller: ALICE,
  }
}

/** Turns the switch on the way the page does: with the destination the read just showed. */
async function allow(w: AssistWorld): Promise<AiAssistPolicyWriteResult> {
  const { policy, verdict } = await w.provider.getPolicy({})
  return w.provider.setPolicy({
    ...policy,
    allowCloud: true,
    cloudDestination: verdict.destination,
  })
}

const SAVED = { status: 'saved' } as const
const DESTINATION_CHANGED = { status: 'refused', reason: 'destination-changed' } as const
const GONE = { allowCloud: false, cloudConsent: null } as const

async function expectNotInForce(w: AssistWorld): Promise<void> {
  expect(await w.provider.getPolicy({})).toMatchObject({
    policy: { allowCloud: false },
    verdict: { reach: 'hub-cloud', servedToPeople: false, blockedBy: 'cloud-not-allowed' },
  })
  expect(await w.provider.getAvailability({ caller: ALICE })).toEqual({
    state: 'unavailable',
    reason: 'hub-not-configured',
  })
  const before = w.calls.length
  expect(await w.provider.generate(gen())).toEqual(NOT_SERVED)
  expect(w.calls).toHaveLength(before)
}

async function storedRow(w: AssistWorld): Promise<unknown> {
  return (await w.world.records.kind(aiRecordKinds['assist-policy']).get('policy'))?.data
}

describe('the permission for an online service is bound to its destination', () => {
  it('holds for the destination it was given for', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    expect(await w.provider.getPolicy({})).toMatchObject({
      policy: { allowCloud: true },
      verdict: { reach: 'hub-cloud', servedToPeople: true },
    })
    expect(await w.provider.generate(gen())).toMatchObject({ status: 'done' })
  })

  it('does not follow the profile to another online address', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    await w.putProfile(OTHER_CLOUD)
    await expectNotInForce(w)
  })

  it('given while the profile was local, it allows nothing once the profile goes online', async () => {
    const w = await makeAssistWorld({ profile: LOCAL_PROFILE })
    await allow(w)
    expect((await w.provider.getPolicy({})).policy.allowCloud).toBe(false)
    await w.putProfile(CLOUD_PROFILE)
    await expectNotInForce(w)
  })

  it('a local server that starts forwarding to an online model was never allowed', async () => {
    const w = await makeAssistWorld({ profile: LOCAL_PROFILE })
    await allow(w)
    await w.putProfile({ ...LOCAL_PROFILE, model: 'big:cloud' })
    await expectNotInForce(w)
  })

  it('another model at the same address needs no new permission', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    await w.putProfile({ ...CLOUD_PROFILE, model: 'another-model' })
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
    expect(await w.provider.generate(gen())).toMatchObject({ status: 'done' })
  })

  it('another provider type at the same address is another destination', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    await w.putProfile({ ...CLOUD_PROFILE, kind: 'openai' })
    await expectNotInForce(w)
  })

  it('turning it on again allows the new destination', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    await w.putProfile(OTHER_CLOUD)
    await allow(w)
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
    await w.putProfile(CLOUD_PROFILE)
    await expectNotInForce(w)
  })

  it('a stored "on" with no destination beside it allows nothing', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    const { policy } = await w.provider.getPolicy({})
    w.world.seed('assist-policy', { id: 'policy', data: { ...policy, allowCloud: true } })
    await expectNotInForce(w)
  })

  it('a destination that cannot be read stores no permission', async () => {
    const unplaced = { id: 'p', baseUrl: 'not an address' } as const
    const w = await makeAssistWorld({ profile: unplaced })
    expect((await w.provider.getPolicy({})).verdict.destination).toBeNull()
    expect(await allow(w)).toEqual(DESTINATION_CHANGED)
    expect(await storedRow(w)).toMatchObject(GONE)
    await expectNotInForce(w)
  })

  it('a profile that cannot be read stores nothing at all: unknown is never allowed', async () => {
    let failing = false
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, failProfileRead: () => failing })
    const { policy } = await w.provider.getPolicy({})
    const before = await storedRow(w)
    const { verdict } = await w.provider.getPolicy({})
    failing = true
    await expect(
      w.provider.setPolicy({ ...policy, allowCloud: true, cloudDestination: verdict.destination }),
    ).rejects.toThrow()
    expect(await storedRow(w)).toEqual(before)
    expect(await w.provider.getAvailability({ caller: ALICE })).toEqual({ state: 'unknown' })
    expect(await w.provider.generate(gen())).toEqual({ status: 'error' })
  })

  it('what is kept is the address alone: no key, no credentials, no query, and never a log line', async () => {
    const secret = {
      id: 'p',
      baseUrl: 'https://llm.example.com/v1?key=QUERYSECRET',
      apiKey: 'KEYSECRET',
    }
    const w = await makeAssistWorld({ profile: secret })
    await allow(w)
    const row = JSON.stringify(await storedRow(w))
    expect(row).toContain('https://llm.example.com/v1')
    expect(row).not.toContain('KEYSECRET')
    expect(row).not.toContain('QUERYSECRET')
    expect(JSON.stringify(w.logs)).not.toContain('llm.example.com')
    // The same address with another query is the same destination.
    await w.putProfile({ ...secret, baseUrl: 'https://llm.example.com/v1/?key=OTHER' })
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
  })

  it('turning it off forgets the destination', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    const { policy } = await w.provider.getPolicy({})
    expect(
      await w.provider.setPolicy({ ...policy, allowCloud: false, cloudDestination: null }),
    ).toEqual(SAVED)
    expect(await storedRow(w)).toMatchObject(GONE)
  })
})

describe('the administrator allows only the destination the read showed', () => {
  it('the verdict names the provider type and the address, and nothing that is a secret', async () => {
    const w = await makeAssistWorld({
      profile: {
        id: 'p',
        baseUrl: 'https://user:URLSECRET@LLM.example.com:8443/v1/?key=QUERYSECRET#frag',
        apiKey: 'KEYSECRET',
        extraHeaders: [{ name: 'X-Upstream', value: 'HEADERSECRET' }],
      },
    })
    const view = await w.provider.getPolicy({})
    expect(view.verdict.destination).toEqual({
      providerType: 'openai-compatible',
      address: 'https://llm.example.com:8443/v1',
    })
    expect(JSON.stringify(view)).not.toMatch(/SECRET|X-Upstream|frag/)
  })

  it('names no destination when no profile is chosen', async () => {
    const w = await makeAssistWorld({ profile: null })
    expect((await w.provider.getPolicy({})).verdict.destination).toBeNull()
  })

  it('a provider type with a fixed endpoint is shown that endpoint', async () => {
    const w = await makeAssistWorld({ profile: { id: 'p', kind: 'anthropic', baseUrl: '' } })
    expect((await w.provider.getPolicy({})).verdict.destination).toEqual({
      providerType: 'anthropic',
      address: 'https://api.anthropic.com/v1',
    })
  })

  it('saves the permission for the destination that was shown', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    expect(await allow(w)).toEqual(SAVED)
    expect(await storedRow(w)).toMatchObject({ allowCloud: true })
  })

  it('refuses, and writes nothing, when the profile moved after the read', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, policy: { maxBatch: 7 } })
    const { policy, verdict } = await w.provider.getPolicy({})
    const before = await storedRow(w)
    await w.putProfile(OTHER_CLOUD)
    expect(
      await w.provider.setPolicy({
        ...policy,
        maxBatch: 9,
        allowCloud: true,
        cloudDestination: verdict.destination,
      }),
    ).toEqual(DESTINATION_CHANGED)
    expect(await storedRow(w)).toEqual(before)
    await expectNotInForce(w)
  })

  it('refuses a permission that names no destination', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    const { policy } = await w.provider.getPolicy({})
    const before = await storedRow(w)
    expect(
      await w.provider.setPolicy({ ...policy, allowCloud: true, cloudDestination: null }),
    ).toEqual(DESTINATION_CHANGED)
    expect(await storedRow(w)).toEqual(before)
  })

  it('refuses when the profile is gone', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    const { policy, verdict } = await w.provider.getPolicy({})
    await w.store.delete('p')
    expect(
      await w.provider.setPolicy({
        ...policy,
        allowCloud: true,
        cloudDestination: verdict.destination,
      }),
    ).toEqual(DESTINATION_CHANGED)
  })
})

describe('a permission whose destination no longer matches is gone, not dormant', () => {
  it('is withdrawn when the administrator reads the policy, and going back asks again', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    await w.putProfile(OTHER_CLOUD)
    await expectNotInForce(w)
    expect(await storedRow(w)).toMatchObject(GONE)
    await w.putProfile(CLOUD_PROFILE)
    await expectNotInForce(w)
    expect(await allow(w)).toEqual(SAVED)
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
  })

  it('is withdrawn when a person asks, with no administrator looking', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    await w.putProfile(OTHER_CLOUD)
    expect(await w.provider.generate(gen())).toEqual(NOT_SERVED)
    expect(await storedRow(w)).toMatchObject(GONE)
    await w.putProfile(CLOUD_PROFILE)
    expect(await w.provider.generate(gen())).toEqual(NOT_SERVED)
    expect(w.calls).toHaveLength(0)
  })

  it('keeps everything else of the policy when it withdraws', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, policy: { maxBatch: 7 } })
    await allow(w)
    await w.putProfile(OTHER_CLOUD)
    await w.provider.getPolicy({})
    expect(await storedRow(w)).toMatchObject({ ...GONE, profileId: 'p', maxBatch: 7 })
  })

  it('a profile read that fails withdraws nothing', async () => {
    let failing = false
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, failProfileRead: () => failing })
    await allow(w)
    const before = await storedRow(w)
    failing = true
    await expect(w.provider.getPolicy({})).rejects.toThrow()
    expect(await w.provider.generate(gen())).toEqual({ status: 'error' })
    expect(await storedRow(w)).toEqual(before)
    failing = false
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
  })

  it('a profile read that comes back empty withdraws nothing', async () => {
    let empty = false
    const w = await makeAssistWorld({
      profile: CLOUD_PROFILE,
      profileRead: (read) => (empty ? Promise.resolve(null) : read()),
    })
    await allow(w)
    const before = await storedRow(w)
    empty = true
    expect((await w.provider.getPolicy({})).verdict).toMatchObject({ blockedBy: 'no-profile' })
    expect(await w.provider.generate(gen())).toEqual(NOT_SERVED)
    expect(await storedRow(w)).toEqual(before)
    empty = false
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
  })

  it('one read that shows another destination is not enough: a second read must confirm it', async () => {
    let wrongOnce: LlmProfile | null = null
    const w = await makeAssistWorld({
      profile: CLOUD_PROFILE,
      profileRead: async (read) => {
        const wrong = wrongOnce
        wrongOnce = null
        return wrong ?? read()
      },
    })
    await allow(w)
    const before = await storedRow(w)
    wrongOnce = {
      ...(await w.store.getById('p'))!,
      providerConfig: { baseUrl: OTHER_CLOUD.baseUrl },
    }
    // Not served on the read that saw it, and nothing destroyed.
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(false)
    expect(await storedRow(w)).toEqual(before)
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
  })
})

describe('the extra headers of a profile are part of where it sends text', () => {
  const ROUTED = {
    ...CLOUD_PROFILE,
    extraHeaders: [
      { name: 'X-Upstream', value: 'HEADERSECRET-A' },
      { name: 'X-Team', value: 'home' },
    ],
  }

  it('a changed header value is another destination, and the permission is gone', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    await allow(w)
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
    await w.putProfile({
      ...ROUTED,
      extraHeaders: [
        { name: 'X-Upstream', value: 'HEADERSECRET-B' },
        { name: 'X-Team', value: 'home' },
      ],
    })
    await expectNotInForce(w)
    expect(await storedRow(w)).toMatchObject(GONE)
    await w.putProfile(ROUTED)
    await expectNotInForce(w)
  })

  it('a header added to a profile that had none, or renamed, is another destination', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    await w.putProfile({ ...CLOUD_PROFILE, extraHeaders: [{ name: 'X-Upstream', value: 'x' }] })
    await expectNotInForce(w)
    await allow(w)
    await w.putProfile({ ...CLOUD_PROFILE, extraHeaders: [{ name: 'X-Other', value: 'x' }] })
    await expectNotInForce(w)
  })

  it('the same headers in another order are the same destination', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    await allow(w)
    await w.putProfile({ ...ROUTED, extraHeaders: [...ROUTED.extraHeaders].reverse() })
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
  })

  it('no header value is stored, shown or logged', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    await allow(w)
    await w.putProfile({
      ...ROUTED,
      extraHeaders: [{ name: 'X-Upstream', value: 'HEADERSECRET-B' }],
    })
    const view = await w.provider.getPolicy({})
    const policyRow = JSON.stringify(await storedRow(w))
    for (const text of [policyRow, JSON.stringify(view), JSON.stringify(w.logs)]) {
      expect(text).not.toMatch(/HEADERSECRET|X-Upstream/)
    }
  })

  it('what is stored for the headers is a digest, never a value', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    await allow(w)
    const row = JSON.stringify(await storedRow(w))
    expect(row).not.toMatch(/HEADERSECRET|X-Upstream|X-Team|home/)
    expect(await storedRow(w)).toMatchObject({
      cloudConsent: { headersDigest: expect.stringMatching(/^[0-9a-f]{64}$/) },
    })
  })
})
