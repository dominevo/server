/**
 * The administrator's permission for an online service is a permission for ONE destination
 * (planning#1520): the profile, its provider type and the address it dials. It never follows the
 * profile to an address nobody allowed.
 */
import type { AiAssistPolicyWriteResult, LlmProfile } from '@dominevo/types'
import { createHash, createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { StoredAssistPolicySchema } from '../assist/cloud-consent.js'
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
    // Another key is not another destination.
    await w.putProfile({ ...secret, apiKey: 'OTHERKEYSECRET' })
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
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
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
      fingerprint: expect.any(String),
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

  it('what is stored for the headers is a keyed fingerprint, never a value', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    await allow(w)
    const row = JSON.stringify(await storedRow(w))
    expect(row).not.toMatch(/HEADERSECRET|X-Upstream|X-Team|home/)
    expect(await storedRow(w)).toMatchObject({
      cloudConsent: { fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) },
    })
  })
})

describe('the save is compared by a fingerprint of everything the permission is bound to', () => {
  const ROUTED = {
    ...CLOUD_PROFILE,
    extraHeaders: [{ name: 'X-Upstream', value: 'HEADERSECRET-A' }],
  }
  const fingerprintOf = async (w: AssistWorld): Promise<string | undefined> =>
    (await w.provider.getPolicy({})).verdict.destination?.fingerprint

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
    expect(
      await w.provider.setPolicy({
        ...a.policy,
        maxBatch: 9,
        allowCloud: true,
        cloudDestination: a.verdict.destination,
      }),
    ).toEqual(DESTINATION_CHANGED)
    expect(await storedRow(w)).toEqual(before)
    await expectNotInForce(w)
    // What A is shown after the refusal has another fingerprint, and that one saves.
    expect(await fingerprintOf(w)).not.toBe(a.verdict.destination?.fingerprint)
    expect(await allow(w)).toEqual(SAVED)
  })

  it('an echo that names the right address under a made-up fingerprint is refused', async () => {
    const w = await makeAssistWorld({ profile: ROUTED })
    const { policy, verdict } = await w.provider.getPolicy({})
    expect(
      await w.provider.setPolicy({
        ...policy,
        allowCloud: true,
        cloudDestination: {
          providerType: 'openai-compatible',
          address: 'https://llm.example.com/v1',
          fingerprint: '0'.repeat(64),
        },
      }),
    ).toEqual(DESTINATION_CHANGED)
    expect(verdict.destination?.address).toBe('https://llm.example.com/v1')
  })

  it('covers the base URL as it is dialed: another query or another user in it is another destination, under the same shown address', async () => {
    const routed = { id: 'p', baseUrl: 'https://gw.example.com/v1?upstream=UPSTREAM-A' }
    const w = await makeAssistWorld({ profile: routed })
    const shownBefore = (await w.provider.getPolicy({})).verdict.destination
    expect(shownBefore?.address).toBe('https://gw.example.com/v1')
    await allow(w)
    expect((await w.provider.getPolicy({})).verdict.servedToPeople).toBe(true)
    // The gateway is told another upstream by the query: what people are shown does not move.
    await w.putProfile({ ...routed, baseUrl: 'https://gw.example.com/v1?upstream=UPSTREAM-B' })
    const shownAfter = (await w.provider.getPolicy({})).verdict.destination
    expect(shownAfter?.address).toBe('https://gw.example.com/v1')
    expect(shownAfter?.fingerprint).not.toBe(shownBefore?.fingerprint)
    await expectNotInForce(w)
    // A save drawn before the change is refused; one drawn after it allows the new upstream.
    const { policy } = await w.provider.getPolicy({})
    expect(
      await w.provider.setPolicy({ ...policy, allowCloud: true, cloudDestination: shownBefore }),
    ).toEqual(DESTINATION_CHANGED)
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
      data: { ...policy, allowCloud: true, cloudConsent: OLDER },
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
      cloudConsent: { fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) },
    })
  })
})

describe('a save that answered saved is never lost to a withdrawal', () => {
  it('a withdrawal in progress does not write over a save that lands meanwhile', async () => {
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
    const { policy } = await w.provider.getPolicy({})
    save = () =>
      w.provider.setPolicy({
        ...policy,
        runsPerMinute: 17,
        allowCloud: false,
        cloudDestination: null,
      })
    await w.putProfile(OTHER_CLOUD)
    reads = 0
    await w.provider.getPolicy({})
    reads = null
    expect(saved).not.toBeNull()
    expect(await saved).toEqual(SAVED)
    expect(await storedRow(w)).toMatchObject({ runsPerMinute: 17, ...GONE })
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
    (await w.provider.getPolicy({})).verdict.destination?.fingerprint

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
    expect(unread.policy).toMatchObject({ profileId: 'p', allowCloud: false })
    expect(unread.verdict).toEqual({
      reach: 'hub-cloud',
      destination: null,
      servedToPeople: false,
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
