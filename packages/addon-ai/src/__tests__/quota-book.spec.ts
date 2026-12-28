/**
 * What an account used, kept by its id alone (planning#1665). Nothing here is a model: whatever
 * spends an account's requests can keep its count in the same book.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { AccountQuota, QuotaWindow } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { AccountQuotaError, QuotaBook, TRY_AGAIN_MS } from '../quota/quota-book.js'
import { aiRecordKinds } from '../record-kinds.js'
import { makeAiRecords } from './support/fake-records.js'
import { createTestLogger } from './support/logger.js'

const START = Date.parse('2026-03-10T10:00:00Z')
const MIDNIGHT = Date.parse('2026-03-11T00:00:00Z')
const NONE = { requests: 0, tokens: 0 }
const daily = (over: Partial<QuotaWindow> = {}): QuotaWindow => ({
  counts: 'requests',
  period: 'day',
  limit: 2,
  reset: { kind: 'fixed', hour: 0, timeZone: 'UTC' },
  ...over,
})
const free = (...windows: readonly QuotaWindow[]): AccountQuota => ({
  freeOnly: true,
  windows: [...windows],
})

async function book() {
  const world = await makeAiRecords()
  const { logger } = createTestLogger()
  const clock = { now: START }
  const open = (): QuotaBook =>
    new QuotaBook({
      kind: world.records.kind(aiRecordKinds['account-quotas']),
      logger,
      now: () => clock.now,
    })
  let quotas = open()
  const begin = (
    accountId: string,
    quota: AccountQuota | null,
    atMost = { requests: 1, tokens: 0 },
    scope: string | null = null,
  ) => quotas.begin({ accountId, quota, scope, atMost })
  return {
    world,
    clock,
    begin,
    /** One use that was answered and cost what it could at most. */
    use: async (accountId: string, quota: AccountQuota | null, headers = {}) =>
      (await begin(accountId, quota)).settle({ requests: 1, tokens: 0 }, headers),
    state: (accountId: string, quota: AccountQuota | null, scope: string | null = null) =>
      quotas.stateOf(accountId, quota, scope),
    forget: (accountId: string) => quotas.forget(accountId),
    restart: () => {
      quotas = open()
    },
  }
}
const refusal = (reason: AccountQuotaError['reason'], until: number | null) =>
  expect.objectContaining({ name: 'AccountQuotaError', reason, until })

describe('an account for its free quota only', () => {
  it('stops at its limit and comes back by itself after the reset', async () => {
    const b = await book()
    const quota = free(daily())
    await b.use('a', quota)
    await b.use('a', quota)
    await expect(b.begin('a', quota)).rejects.toEqual(refusal('resting', MIDNIGHT))
    expect(await b.state('a', quota)).toMatchObject({
      windows: [{ used: 2, resetsAt: MIDNIGHT }],
      resting: true,
      restingUntil: MIDNIGHT,
    })
    b.clock.now = MIDNIGHT
    expect(await b.state('a', quota)).toMatchObject({ resting: false, windows: [{ used: 0 }] })
    await b.use('a', quota)
  })

  it('is not used at all while no limit is declared for the use', async () => {
    const b = await book()
    await expect(b.begin('a', free())).rejects.toEqual(refusal('not-declared', null))
    const other = free(daily({ scope: 'other' }))
    await expect(b.begin('a', other, NONE, 'mine')).rejects.toEqual(refusal('not-declared', null))
  })

  it('counts a use before it is made: two at once do not both take the last one', async () => {
    const b = await book()
    const quota = free(daily({ limit: 1 }))
    const both = await Promise.allSettled([b.begin('a', quota), b.begin('a', quota)])
    expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
  })

  it('does not begin what may go past the limit, and gives back what was not used', async () => {
    const b = await book()
    const quota = free(daily({ counts: 'tokens', limit: 1000 }))
    const first = await b.begin('a', quota, { requests: 1, tokens: 800 })
    await expect(b.begin('a', quota, { requests: 1, tokens: 300 })).rejects.toEqual(
      refusal('used-up', MIDNIGHT),
    )
    await first.settle({ requests: 1, tokens: 100 }, {})
    expect(await b.state('a', quota)).toMatchObject({ windows: [{ used: 100 }], resting: false })
    // Nobody said what this one cost: the most it could stays counted.
    const second = await b.begin('a', quota, { requests: 1, tokens: 300 })
    await second.settle(null, {})
    expect(await b.state('a', quota)).toMatchObject({ windows: [{ used: 400 }] })
  })

  it('is not used when its count cannot be written down', async () => {
    const b = await book()
    const kind = b.world.records.kind(aiRecordKinds['account-quotas'])
    const { logger } = createTestLogger()
    const deaf = new QuotaBook({
      kind: { ...kind, get: kind.get.bind(kind), put: () => Promise.reject(new Error('full')) },
      logger,
      now: () => START,
    })
    const ask = { accountId: 'a', scope: null, atMost: { requests: 1, tokens: 0 } }
    await expect(deaf.begin({ ...ask, quota: free(daily()) })).rejects.toThrow('full')
    // One that may be paid for goes on: only its figures are late.
    await expect(
      deaf.begin({ ...ask, quota: { freeOnly: false, windows: [daily()] } }),
    ).resolves.toBeDefined()
  })
})

describe('an account that may be paid for', () => {
  it('goes on past a declared limit, which is still counted', async () => {
    const b = await book()
    const quota: AccountQuota = { freeOnly: false, windows: [daily({ limit: 1 })] }
    await b.use('a', quota)
    await b.use('a', quota)
    expect(await b.state('a', quota)).toMatchObject({ windows: [{ used: 2 }], resting: false })
  })
})

describe("the provider's own word", () => {
  it('"too many requests" makes the account rest until it said, also over a restart', async () => {
    const b = await book()
    const hold = await b.begin('a', null)
    await hold.tooMany({ 'retry-after': '3600' })
    const rests = { resting: true, restingUntil: START + 3_600_000 }
    expect(await b.state('a', null)).toMatchObject(rests)
    b.restart()
    expect(await b.state('a', null)).toMatchObject(rests)
    expect(await b.state('b', null)).toMatchObject({ resting: false, restingUntil: null })
    b.clock.now += 3_600_000
    expect(await b.state('a', null)).toMatchObject({ resting: false, restingUntil: null })
  })

  it('without a time: the declared limit says until when, else nobody does and it is tried again soon', async () => {
    const b = await book()
    const quota = free(daily({ limit: 1 }))
    await (await b.begin('a', quota)).tooMany({})
    expect(await b.state('a', quota)).toMatchObject({ resting: true, restingUntil: MIDNIGHT })
    await (await b.begin('b', null)).tooMany({})
    expect(await b.state('b', null)).toMatchObject({ resting: true, restingUntil: null })
    b.clock.now += TRY_AGAIN_MS
    expect(await b.state('b', null)).toMatchObject({ resting: false })
  })

  it('"nothing left" in an answer makes it rest until the reset it names, also over a restart', async () => {
    const b = await book()
    await b.use('a', null, {
      'x-ratelimit-remaining-requests': '0',
      'x-ratelimit-reset-requests': '1m',
    })
    b.restart()
    expect(await b.state('a', null)).toMatchObject({
      resting: true,
      restingUntil: START + 60_000,
      observed: [{ name: 'requests', remaining: 0 }],
    })
  })

  it('an answer ends a rest of before it began, not one that began meanwhile', async () => {
    const b = await book()
    const early = await b.begin('a', null)
    b.clock.now += 10
    await (await b.begin('a', null)).tooMany({ 'retry-after': '600' })
    await early.settle({ requests: 1, tokens: 1 }, {})
    expect(await b.state('a', null)).toMatchObject({ resting: true })
    b.clock.now += 10
    await b.use('a', null)
    expect(await b.state('a', null)).toMatchObject({ resting: false })
  })
})

describe('what is kept', () => {
  it('the count survives a restart, another limit, and goes with the account', async () => {
    const b = await book()
    await b.use('a', free(daily()))
    b.restart()
    const wider = free(daily({ limit: 50 }))
    expect(await b.state('a', wider)).toMatchObject({ windows: [{ used: 1 }] })
    await b.forget('a')
    expect(b.world.tables.get('account-quotas')?.size ?? 0).toBe(0)
    expect(await b.state('a', wider)).toMatchObject({ windows: [{ used: 0, resetsAt: null }] })
  })

  it('a count that cannot be read is an error, never "nothing used", and is read again', async () => {
    const b = await book()
    b.world.seed('account-quotas', { id: 'a', data: { used: 'many' } })
    await expect(b.state('a', null)).rejects.toThrow()
    await expect(b.begin('a', free(daily()))).rejects.toThrow()
    b.world.seed('account-quotas', { id: 'a', data: {} })
    expect(await b.state('a', null)).toMatchObject({ resting: false })
  })
})

describe('the book', () => {
  it('knows nothing of models: no file of it names one', () => {
    const dir = fileURLToPath(new URL('../quota/', import.meta.url))
    const files = readdirSync(dir)
    expect(files).toContain('quota-book.ts')
    for (const file of files) {
      const source = readFileSync(`${dir}${file}`, 'utf8')
      expect(source, file).not.toMatch(/\bLlm|llm|profile/i)
      expect(source, file).not.toMatch(/from '\.\.\//)
    }
  })
})
