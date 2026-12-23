/**
 * The one row of `assist-policy` is written a change at a time (planning#1520): a change that
 * fails or never settles gives its turn to the next one, and writes nothing.
 */
import { AI_ASSIST_POLICY_DEFAULTS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { StoredAssistPolicy } from '../assist/cloud-consent.js'
import { AssistPolicyStore } from '../assist/policy-store.js'
import { makeAiRecords } from './support/fake-records.js'
import { createTestLogger } from './support/logger.js'

async function makeStore(changeTimeoutMs?: number): Promise<AssistPolicyStore> {
  const world = await makeAiRecords()
  return AssistPolicyStore.of(world.records, createTestLogger().logger, changeTimeoutMs)
}

const BASE: StoredAssistPolicy = {
  ...AI_ASSIST_POLICY_DEFAULTS,
  cloudConsent: null,
  fingerprintSalt: null,
}

describe('assist policy store: one change at a time', () => {
  it('a change that throws writes nothing and does not hold back the next one', async () => {
    const store = await makeStore()
    await store.update(async () => ({ ...BASE, maxBatch: 3 }))
    await expect(
      store.update(async () => {
        throw new Error('profile store is closed')
      }),
    ).rejects.toThrow('profile store is closed')
    expect(await store.update(async (current) => ({ ...current, maxBatch: 5 }))).toMatchObject({
      maxBatch: 5,
    })
    expect((await store.read()).maxBatch).toBe(5)
  })

  it('a change waits for the one before it and sees what that one wrote', async () => {
    const store = await makeStore()
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = store.update(async (current) => {
      await held
      return { ...current, maxBatch: 3 }
    })
    const second = store.update(async (current) => ({
      ...current,
      runsPerMinute: current.maxBatch === 3 ? 33 : 1,
    }))
    release()
    await first
    expect(await second).toMatchObject({ maxBatch: 3, runsPerMinute: 33 })
  })

  it('a change that never settles is given up, writes nothing even if it answers later, and the next one runs', async () => {
    const store = await makeStore(20)
    let answerLate: (value: typeof BASE) => void = () => undefined
    const stuck = store.update(
      () =>
        new Promise((resolve) => {
          answerLate = resolve
        }),
    )
    const next = store.update(async (current) => ({ ...current, maxBatch: 5 }))
    await expect(stuck).rejects.toThrow(/did not settle/)
    expect(await next).toMatchObject({ maxBatch: 5 })
    answerLate({ ...BASE, maxBatch: 99 })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect((await store.read()).maxBatch).toBe(5)
  })
})
