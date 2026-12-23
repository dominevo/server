/**
 * The administrator's permission for an online service is a permission for ONE destination
 * (planning#1520): the profile, its provider type and the address it dials. It never follows the
 * profile to an address nobody allowed.
 */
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

async function allow(w: AssistWorld): Promise<void> {
  const { policy } = await w.provider.getPolicy({})
  await w.provider.setPolicy({ ...policy, allowCloud: true })
}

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
    await allow(w)
    expect(await storedRow(w)).toMatchObject({ allowCloud: false, cloudConsent: null })
    await expectNotInForce(w)
  })

  it('a profile that cannot be read stores nothing at all: unknown is never allowed', async () => {
    let failing = false
    const w = await makeAssistWorld({ profile: CLOUD_PROFILE, failProfileRead: () => failing })
    const { policy } = await w.provider.getPolicy({})
    const before = await storedRow(w)
    failing = true
    await expect(w.provider.setPolicy({ ...policy, allowCloud: true })).rejects.toThrow()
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
    await w.provider.setPolicy({ ...policy, allowCloud: false })
    expect(await storedRow(w)).toMatchObject({ allowCloud: false, cloudConsent: null })
  })
})
