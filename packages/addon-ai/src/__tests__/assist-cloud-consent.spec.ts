/**
 * The administrator's permission for an online service is a permission for ONE destination
 * (planning#1520): the profile, its provider type and the address it dials. It never follows the
 * profile to an address nobody allowed.
 */

import { createHash, createHmac } from 'node:crypto'
import type { AiAssistPolicyWriteResult, LlmProfile } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { StoredAssistPolicySchema } from '../assist/cloud-consent.js'
import { aiRecordKinds } from '../record-kinds.js'
import {
  ALICE,
  type AssistWorld,
  CLOUD_PROFILE,
  LOCAL_PROFILE,
  makeAssistWorld,
  P,
  requestId,
  verdictOf,
  writeOf,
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

/** Puts the profile in the list the way the page does: with the destination the read just showed. */
async function allow(w: AssistWorld): Promise<AiAssistPolicyWriteResult> {
  return w.provider.setPolicy(writeOf(await w.provider.getPolicy({}), LISTED))
}

const SAVED = { status: 'saved' } as const
const LISTED = { automatic: { chat: [P] } }
const DESTINATION_CHANGED = { status: 'refused', reason: 'destination-changed', models: [P] }
const NOT_SHOWN = { status: 'refused', reason: 'online-not-shown', models: [P] }
const GONE = { automatic: { chat: [] } }

async function expectGone(w: AssistWorld): Promise<void> {
  const row = StoredAssistPolicySchema.parse(await storedRow(w))
  expect(row).toMatchObject(GONE)
  expect(row.onlineConsents).toEqual({})
}

async function expectNotInForce(w: AssistWorld): Promise<void> {
  const view = await w.provider.getPolicy({})
  expect(view.verdict.servedToPeople).toBe(false)
  expect(verdictOf(view)).toMatchObject({ reach: 'hub-cloud', onlinePermitted: false })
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
    const view = await w.provider.getPolicy({})
    expect(view.verdict.servedToPeople).toBe(true)
    expect(verdictOf(view)).toMatchObject({ reach: 'hub-cloud', onlinePermitted: true })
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
    expect(verdictOf(await w.provider.getPolicy({})).onlinePermitted).toBe(false)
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

  it('a place in the list with no destination beside it allows nothing', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    const view = await w.provider.getPolicy({})
    expect(view.policy.automatic).toEqual(LISTED.automatic)
    expect(verdictOf(view).blockedBy).toBe('cloud-not-allowed')
    await expectNotInForce(w)
  })

  it('a destination that cannot be read stores no permission', async () => {
    const unplaced = { id: 'p', baseUrl: 'not an address' } as const
    const w = await makeAssistWorld({ profile: unplaced, policy: GONE })
    expect(verdictOf(await w.provider.getPolicy({})).destination).toBeNull()
    expect(await allow(w)).toEqual(NOT_SHOWN)
    expect(StoredAssistPolicySchema.parse(await storedRow(w)).onlineConsents).toEqual({})
    await expectNotInForce(w)
  })

  it('a profile that cannot be read stores nothing at all: unknown is never allowed', async () => {
    let failing = false
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, failProfileRead: () => failing })
    const view = await w.provider.getPolicy({})
    const before = await storedRow(w)
    failing = true
    await expect(w.provider.setPolicy(writeOf(view, LISTED))).rejects.toThrow()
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
    // Another key is not another destination.
    await w.putProfile({ ...secret, apiKey: 'OTHERKEYSECRET' })
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
  })

  it('taking it out of the list forgets the destination, even when the page still sends it', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    const view = await w.provider.getPolicy({})
    expect(await w.provider.setPolicy(writeOf(view, GONE))).toEqual(SAVED)
    await expectGone(w)
  })

  it('an online profile in the list of an ability it does not have is refused', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    const view = await w.provider.getPolicy({})
    expect(await w.provider.setPolicy(writeOf(view, { automatic: { talk: [P] } }))).toEqual({
      status: 'refused',
      reason: 'ability-off',
      models: [P],
    })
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
    expect(verdictOf(view).destination).toEqual({
      providerType: 'openai-compatible',
      address: 'https://llm.example.com:8443/v1',
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(JSON.stringify(view)).not.toMatch(/SECRET|X-Upstream|frag/)
  })

  it('a hub without profiles has nothing to show', async () => {
    const w = await makeAssistWorld({ profile: null })
    expect((await w.provider.getPolicy({})).verdict).toEqual({
      profiles: [],
      servedToPeople: false,
    })
  })

  it('shows where a profile goes before it enters any list', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, policy: GONE })
    expect(verdictOf(await w.provider.getPolicy({}))).toEqual({
      model: P,
      reach: 'hub-cloud',
      destination: expect.objectContaining({ address: 'https://llm.example.com/v1' }),
      onlinePermitted: false,
      blockedBy: null,
    })
  })

  it('a provider type with a fixed endpoint is shown that endpoint', async () => {
    const w = await makeAssistWorld({ profile: { id: 'p', kind: 'anthropic', baseUrl: '' } })
    expect(verdictOf(await w.provider.getPolicy({})).destination).toEqual({
      providerType: 'anthropic',
      address: 'https://api.anthropic.com/v1',
      fingerprint: expect.any(String),
    })
  })

  it('saves the permission for the destination that was shown', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    expect(await allow(w)).toEqual(SAVED)
    expect(await storedRow(w)).toMatchObject({
      onlineConsents: { [P]: { address: 'https://llm.example.com/v1' } },
    })
  })

  it('refuses, and writes nothing, when the profile moved after the read', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, policy: { maxBatch: 7 } })
    const view = await w.provider.getPolicy({})
    const before = await storedRow(w)
    await w.putProfile(OTHER_CLOUD)
    expect(await w.provider.setPolicy(writeOf(view, { ...LISTED, maxBatch: 9 }))).toEqual(
      DESTINATION_CHANGED,
    )
    expect(await storedRow(w)).toEqual(before)
    await expectNotInForce(w)
  })

  it('refuses a model that enters a list with no destination named', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, policy: GONE })
    const view = await w.provider.getPolicy({})
    const before = await storedRow(w)
    expect(
      await w.provider.setPolicy(writeOf(view, { ...LISTED, onlineDestinations: {} })),
    ).toEqual(NOT_SHOWN)
    expect(await storedRow(w)).toEqual(before)
  })

  it('refuses when the profile is gone', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    const view = await w.provider.getPolicy({})
    await w.store.delete('p')
    expect(await w.provider.setPolicy(writeOf(view, LISTED))).toEqual({
      status: 'refused',
      reason: 'profile-missing',
      models: [P],
    })
  })
})

describe('a save about something else leaves a listed model as it was', () => {
  const other = (view: Awaited<ReturnType<AssistWorld['provider']['getPolicy']>>) =>
    writeOf(view, { dailyTokensPerPerson: 5000, features: {}, onlineDestinations: {} })
  const OFF = [{ ability: 'chat', origin: 'table', on: false, test: null }]

  it('its permission stands without being named again', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    expect(await w.provider.setPolicy(other(await w.provider.getPolicy({})))).toEqual(SAVED)
    expect(verdictOf(await w.provider.getPolicy({})).onlinePermitted).toBe(true)
  })

  it('and one that has none gets none', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    expect(await w.provider.setPolicy(other(await w.provider.getPolicy({})))).toEqual(SAVED)
    await expectNotInForce(w)
  })

  it('a permission is not moved to an address nobody was shown', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    const write = other(await w.provider.getPolicy({}))
    await w.putProfile(OTHER_CLOUD)
    expect(await w.provider.setPolicy(write)).toEqual(SAVED)
    await expectNotInForce(w)
  })

  it('never gives back what another administrator took away since the read', async () => {
    const w = await makeAssistWorld({
      profile: CLOUD_PROFILE,
      policy: { ...LISTED, features: { [P]: ['home-questions'] } },
    })
    await allow(w)
    const older = await w.provider.getPolicy({})
    const limit = { dailyTokensPerPerson: 5000, onlineDestinations: {} }
    // One takes the home back; the other, on the page drawn before, saves a limit.
    expect(await w.provider.setPolicy(writeOf(older, { features: {} }))).toEqual(SAVED)
    expect(await w.provider.setPolicy(writeOf(older, limit))).toEqual({
      status: 'refused',
      reason: 'policy-changed',
      models: [],
    })
    const now = await w.provider.getPolicy({})
    expect(now.policy).toMatchObject({ features: {}, dailyTokensPerPerson: null })
    expect(await w.provider.setPolicy(writeOf(now, limit))).toEqual(SAVED)
    expect((await w.provider.getPolicy({})).policy.features).toEqual({})
  })

  it('takes the home away from a model whose chat is off', async () => {
    const w = await makeAssistWorld({
      profile: { ...LOCAL_PROFILE, abilities: OFF },
      policy: { ...LISTED, features: { [P]: ['home-questions', 'home-changes'] } },
    })
    expect(await w.provider.setPolicy(other(await w.provider.getPolicy({})))).toEqual(SAVED)
    expect((await w.provider.getPolicy({})).policy.features).toEqual({})
  })

  it('a model whose chat is off cannot enter the list', async () => {
    const w = await makeAssistWorld({ profile: { ...LOCAL_PROFILE, abilities: OFF }, policy: GONE })
    expect(await w.provider.setPolicy(writeOf(await w.provider.getPolicy({}), LISTED))).toEqual({
      status: 'refused',
      reason: 'ability-off',
      models: [P],
    })
  })
})

describe('a permission whose destination no longer matches is gone, not dormant', () => {
  it('is withdrawn when the administrator reads the policy, and going back asks again', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    await allow(w)
    await w.putProfile(OTHER_CLOUD)
    await expectNotInForce(w)
    await expectGone(w)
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
    await expectGone(w)
    await w.putProfile(CLOUD_PROFILE)
    expect(await w.provider.generate(gen())).toEqual(NOT_SERVED)
    expect(w.calls).toHaveLength(0)
  })

  it('keeps everything else of the policy when it withdraws', async () => {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, policy: { maxBatch: 7 } })
    await allow(w)
    await w.putProfile(OTHER_CLOUD)
    await w.provider.getPolicy({})
    await expectGone(w)
    expect(await storedRow(w)).toMatchObject({ maxBatch: 7 })
  })

  it('takes only that profile out of the lists, and leaves the permission of the others', async () => {
    const q = { ...OTHER_CLOUD, id: 'q', name: 'second' }
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, more: [q], online: true })
    await w.putProfile({ ...CLOUD_PROFILE, baseUrl: 'https://third.example.org/v1' })
    await w.provider.getPolicy({})
    const row = StoredAssistPolicySchema.parse(await storedRow(w))
    expect(row.automatic).toEqual({ chat: ['ai:q'] })
    expect(Object.keys(row.onlineConsents)).toEqual(['ai:q'])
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
    expect(verdictOf(await w.provider.getPolicy({})).blockedBy).toBe('profile-missing')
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
    await expectGone(w)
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

  it('what is stored for the headers is a keyed fingerprint, never a value', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    await allow(w)
    const row = JSON.stringify(await storedRow(w))
    expect(row).not.toMatch(/HEADERSECRET|X-Upstream|X-Team|"home"/)
    expect(await storedRow(w)).toMatchObject({
      onlineConsents: { [P]: { fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) } },
    })
  })
})

describe('the save is compared by a fingerprint of everything the permission is bound to', () => {
  const ROUTED = {
    ...CLOUD_PROFILE,
    extraHeaders: [{ name: 'X-Upstream', value: 'HEADERSECRET-A' }],
  }
  const fingerprintOf = async (w: AssistWorld): Promise<string | undefined> =>
    verdictOf(await w.provider.getPolicy({})).destination?.fingerprint

  it('one administrator reads, another changes a header, the first saves: refused, nothing written', async () => {
    const w = await makeAssistWorld({ profile: ROUTED, policy: { maxBatch: 7 } })
    // Administrator A draws the card.
    const a = await w.provider.getPolicy({})
    const before = await storedRow(w)
    // Administrator B points the gateway at another upstream: same address, same provider type.
    await w.putProfile({
      ...ROUTED,
      extraHeaders: [{ name: 'X-Upstream', value: 'HEADERSECRET-B' }],
    })
    expect(await w.provider.setPolicy(writeOf(a, { ...LISTED, maxBatch: 9 }))).toEqual(
      DESTINATION_CHANGED,
    )
    expect(await storedRow(w)).toEqual(before)
    await expectNotInForce(w)
    // What A is shown after the refusal has another fingerprint, and that one saves.
    expect(await fingerprintOf(w)).not.toBe(verdictOf(a).destination?.fingerprint)
    expect(await allow(w)).toEqual(SAVED)
  })

  it('an echo that names the right address under a made-up fingerprint is refused', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    const view = await w.provider.getPolicy({})
    const made = {
      providerType: 'openai-compatible',
      address: 'https://llm.example.com/v1',
      fingerprint: '0'.repeat(64),
    }
    expect(
      await w.provider.setPolicy(writeOf(view, { ...LISTED, onlineDestinations: { [P]: made } })),
    ).toEqual(DESTINATION_CHANGED)
    expect(verdictOf(view).destination?.address).toBe('https://llm.example.com/v1')
  })

  it('covers the base URL as it is dialed: another query or another user in it is another destination, under the same shown address', async () => {
    const routed = { id: 'p', baseUrl: 'https://gw.example.com/v1?upstream=UPSTREAM-A' }
    const w = await makeAssistWorld({ profile: routed })
    const drawn = await w.provider.getPolicy({})
    const shownBefore = verdictOf(drawn).destination
    expect(shownBefore?.address).toBe('https://gw.example.com/v1')
    await allow(w)
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
    // The gateway is told another upstream by the query: what people are shown does not move.
    await w.putProfile({ ...routed, baseUrl: 'https://gw.example.com/v1?upstream=UPSTREAM-B' })
    const shownAfter = verdictOf(await w.provider.getPolicy({})).destination
    expect(shownAfter?.address).toBe('https://gw.example.com/v1')
    expect(shownAfter?.fingerprint).not.toBe(shownBefore?.fingerprint)
    await expectNotInForce(w)
    // A save drawn before the change is refused; one drawn after it allows the new upstream.
    const { revision } = await w.provider.getPolicy({})
    expect(await w.provider.setPolicy({ ...writeOf(drawn, LISTED), revision })).toEqual(
      DESTINATION_CHANGED,
    )
    expect(await allow(w)).toEqual(SAVED)
    await w.putProfile({
      ...routed,
      baseUrl: 'https://tenant-b@gw.example.com/v1?upstream=UPSTREAM-B',
    })
    await expectNotInForce(w)
    // Neither the query nor the user is stored with the policy, shown or logged.
    const said = JSON.stringify([await storedRow(w), await w.provider.getPolicy({}), w.logs])
    expect(said).not.toMatch(/UPSTREAM|tenant-b/)
  })

  it('is the same on every read and after a restart, and another one per profile, address and header', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    const first = await fingerprintOf(w)
    expect(await fingerprintOf(w)).toBe(first)
    expect(await fingerprintOf(w.restart())).toBe(first)
    await w.putProfile({ ...ROUTED, baseUrl: OTHER_CLOUD.baseUrl })
    const moved = await fingerprintOf(w)
    expect(moved).not.toBe(first)
    await w.putProfile({ ...ROUTED, extraHeaders: [{ name: 'X-Upstream', value: 'other' }] })
    expect([first, moved]).not.toContain(await fingerprintOf(w))
    await w.putProfile(ROUTED)
    expect(await fingerprintOf(w)).toBe(first)
  })

  it('is keyed by a salt this hub keeps: no bare hash of the headers, and another hub answers another value', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    const other = await makeAssistWorld({ profile: ROUTED })
    const fingerprint = await fingerprintOf(w)
    // Same profile, same headers, another hub: a guess cannot be tested without the salt.
    expect(await fingerprintOf(other)).not.toBe(fingerprint)
    const canonical = JSON.stringify([
      'p',
      'openai-compatible',
      'https://llm.example.com/v1',
      [['X-Upstream', 'HEADERSECRET-A']],
    ])
    expect(createHash('sha256').update(canonical).digest('hex')).not.toBe(fingerprint)
    // The salt is the hub's: in its row, never in what it answers or logs.
    const row = StoredAssistPolicySchema.parse(await storedRow(w))
    expect(row.fingerprintSalt).toMatch(/^[\w-]{43}$/)
    expect(
      createHmac('sha256', row.fingerprintSalt ?? '')
        .update(canonical)
        .digest('hex'),
    ).toBe(fingerprint)
    await allow(w)
    const said = JSON.stringify([await w.provider.getPolicy({}), w.logs])
    expect(said).not.toContain(row.fingerprintSalt)
    expect(JSON.stringify(w.logs)).not.toContain(fingerprint)
  })
})

describe('a stored permission the hub cannot read is no permission', () => {
  // What a row written before fingerprints holds.
  const OLDER = {
    profileId: 'p',
    providerType: 'openai-compatible',
    address: 'https://llm.example.com/v1',
    headersDigest: null,
  }

  async function withOlderRow(): Promise<AssistWorld> {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, policy: { maxBatch: 7 } })
    const { policy } = await w.provider.getPolicy({})
    w.world.seed('assist-policy', {
      id: 'policy',
      data: { ...policy, onlineConsents: { [P]: OLDER } },
    })
    return w
  }

  it('reads as not allowed, with everything else of the policy, and says so in the log', async () => {
    const w = await withOlderRow()
    await expectNotInForce(w)
    expect((await w.provider.getPolicy({})).policy.maxBatch).toBe(7)
    const warned = w.logs.filter((entry) => JSON.stringify(entry).includes('not readable'))
    expect(warned.length).toBeGreaterThan(0)
    expect(JSON.stringify(w.logs)).not.toContain('llm.example.com')
  })

  it('does not block the save that replaces it', async () => {
    const w = await withOlderRow()
    expect(await allow(w)).toEqual(SAVED)
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
    expect(await storedRow(w)).toMatchObject({
      maxBatch: 7,
      onlineConsents: { [P]: { fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) } },
    })
  })
})

describe('a save that answered saved is never lost to a withdrawal', () => {
  it('a save that lands during a withdrawal waits for it, and is told that the policy changed', async () => {
    // Profile reads since the pass under test began; `null` = not counting.
    let reads: number | null = null
    let saved: Promise<AiAssistPolicyWriteResult> | null = null
    let save: () => Promise<AiAssistPolicyWriteResult> = async () => SAVED
    const w = await makeAssistWorld({
      profile: CLOUD_PROFILE,
      profileRead: async (read) => {
        const profile = await read()
        if (reads === null) return profile
        reads += 1
        // The second read of the pass is the one that confirms the withdrawal.
        if (reads === 2) {
          saved = save()
          // Long enough for a save nothing holds back to finish.
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
        return profile
      },
    })
    await allow(w)
    const view = await w.provider.getPolicy({})
    save = () => w.provider.setPolicy(writeOf(view, { ...GONE, runsPerMinute: 17 }))
    await w.putProfile(OTHER_CLOUD)
    reads = 0
    await w.provider.getPolicy({})
    reads = null
    expect(saved).not.toBeNull()
    // Not `saved`, which the withdrawal would then have written over.
    expect(await saved).toEqual({ status: 'refused', reason: 'policy-changed', models: [] })
    await expectGone(w)
    const now = await w.provider.getPolicy({})
    expect(await w.provider.setPolicy(writeOf(now, { runsPerMinute: 17 }))).toEqual(SAVED)
    expect((await w.provider.getPolicy({})).policy.runsPerMinute).toBe(17)
  })
})

describe('moving the header values to the keychain is not another destination (planning#1530)', () => {
  const HEADERS = [
    { name: 'X-Upstream', value: 'HEADERSECRET-A' },
    { name: 'X-Flag', value: '' },
    { name: 'X-Team', value: 'home' },
  ]
  const providerRow = (w: AssistWorld): unknown =>
    w.world.tables.get('llm-providers')?.get('prov-p')?.data

  /** An allowed profile whose provider row is as an older version wrote it: plain values. */
  async function allowedOnPlainRow(): Promise<AssistWorld> {
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE })
    w.world.seed('llm-providers', {
      id: 'prov-p',
      data: {
        providerType: 'openai-compatible',
        name: 'Gateway',
        providerConfig: { baseUrl: CLOUD_PROFILE.baseUrl, extraHeaders: HEADERS },
      },
    })
    expect(await allow(w)).toEqual(SAVED)
    return w
  }
  const shownFingerprint = async (w: AssistWorld): Promise<string | undefined> =>
    verdictOf(await w.provider.getPolicy({})).destination?.fingerprint

  it('the fingerprint is the one of the plain values, and the permission is still in force', async () => {
    const w = await allowedOnPlainRow()
    const consent = await storedRow(w)
    const { fingerprintSalt } = StoredAssistPolicySchema.parse(consent)
    // The bytes #1520 signs, spelled out: names and VALUES, sorted, never a marker.
    const expected = createHmac('sha256', fingerprintSalt ?? '')
      .update(
        JSON.stringify([
          'p',
          'openai-compatible',
          CLOUD_PROFILE.baseUrl,
          [
            ['X-Flag', ''],
            ['X-Team', 'home'],
            ['X-Upstream', 'HEADERSECRET-A'],
          ],
        ]),
      )
      .digest('hex')
    expect(await shownFingerprint(w)).toBe(expected)

    await w.store.providers.sealPlainHeaders()
    const after = w.restart()
    expect(JSON.stringify(providerRow(after))).not.toMatch(/HEADERSECRET|home/)
    expect(await shownFingerprint(after)).toBe(expected)
    expect((await after.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
    expect(await after.provider.generate(gen())).toMatchObject({ status: 'done' })
    expect(await storedRow(after)).toEqual(consent)
  })

  it('values that cannot be read are unknown: nothing runs and the permission survives', async () => {
    const w = await allowedOnPlainRow()
    await w.store.providers.sealPlainHeaders()
    const consent = await storedRow(w)
    w.world.keychain.setLocked(true)
    // The administrator is answered, with the state named: off, nothing shown, nothing served.
    const unread = await w.provider.getPolicy({})
    expect(unread.policy).toMatchObject(LISTED)
    expect(unread.verdict.servedToPeople).toBe(false)
    expect(verdictOf(unread)).toEqual({
      model: P,
      reach: 'hub-cloud',
      destination: null,
      onlinePermitted: false,
      blockedBy: 'secret-unavailable',
    })
    expect(JSON.stringify(unread)).not.toContain('HEADERSECRET')
    expect(await w.provider.getAvailability({ caller: ALICE })).toEqual({ state: 'unknown' })
    expect(await w.provider.generate(gen())).toEqual({ status: 'error' })
    expect(w.calls).toHaveLength(0)
    expect(JSON.stringify(w.logs)).toContain('HeaderValueUnavailableError')
    expect(JSON.stringify(w.logs)).not.toContain('HEADERSECRET')
    expect(await storedRow(w)).toEqual(consent)
    w.world.keychain.setLocked(false)
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
  })
})
