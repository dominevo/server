/**
 * Every request the hub sends to a service online is counted against the account it goes to
 * (planning#1665): the real client over a scripted wire, the real store, the hub's own provider.
 */
import { EventEmitter } from 'node:events'
import type { AccountQuota, LlmProvider, QuotaWindow } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createLlmClient, type LlmCallRequest } from '../client/llm-client.js'
import { DefaultsStore } from '../defaults-store.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import { accountsOver } from './support/accounts.js'
import { makeAiRecords } from './support/fake-records.js'
import { makeProfile } from './support/profile.js'
import { putProfile } from './support/put-profile.js'
import { QUIET_WATCH } from './support/quiet-watch.js'

const NOW = Date.parse('2026-03-10T10:00:00Z')
const MIDNIGHT = Date.parse('2026-03-11T00:00:00Z')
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
const TOKENS = { counts: 'tokens' as const, limit: 1_000_000 }

/** A socket that connects at once: the handshake is not what is under test. */
class ConnectedSocket extends EventEmitter {
  constructor() {
    super()
    queueMicrotask(() => this.emit('connect'))
  }
  destroy(): void {}
}

interface Wire {
  status: number
  headers: Record<string, string>
}

const ANSWER = {
  id: '1',
  object: 'chat.completion',
  created: 0,
  model: 'm',
  choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
}
const chunk = (over: Record<string, unknown>): string =>
  `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 0, model: 'm', ...over })}\n\n`
const STREAM = [
  chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' } }] }),
  chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: ANSWER.usage }),
  'data: [DONE]\n\n',
].join('')

/** Two profiles on one provider online, and one on a machine of the house. */
async function setup() {
  const world = await makeAiRecords()
  const store = ProfileStore.of(world.records)
  const wire: Wire = { status: 200, headers: {} }
  let sent = 0
  const fetchImpl: typeof fetch = async (_input, init) => {
    sent += 1
    const streams = String(init?.body ?? '').includes('"stream":true')
    const type = streams ? 'text/event-stream' : 'application/json'
    const body = streams && wire.status === 200 ? STREAM : JSON.stringify(ANSWER)
    return new Response(body, {
      status: wire.status,
      headers: { 'content-type': type, ...wire.headers },
    })
  }
  const accounts = accountsOver(world.records, store.providers, () => NOW)
  const client = accounts.metered(
    createLlmClient({ fetchImpl, connectImpl: () => new ConnectedSocket() }),
  )
  const { provider } = buildLlmProvider({
    watch: QUIET_WATCH,
    store,
    defaults: DefaultsStore.of(world.records),
    accounts,
    client,
    usage: { record: async () => {}, rollup: async () => [] },
  })
  const online = { baseUrl: 'https://192.0.2.1/v1', apiKey: 'k-one' }
  await putProfile(store, makeProfile({ id: 'one', model: 'big', ...online }))
  const one = await store.getById('one')
  if (one === null) throw new Error('not stored')
  const providerId = one.providerId ?? ''
  const two = { ...one, id: 'two', model: 'small' }
  await putProfile(store, makeProfile({ id: 'home', baseUrl: 'http://box.lan:1234/v1' }))
  const home = await store.getById('home')
  if (home === null) throw new Error('not stored')
  const request = (profile: LlmCallRequest['profile']): LlmCallRequest => ({
    profile,
    prompt: 'hello',
    maxTokens: 100,
    retry: { enabled: false, maxAttempts: 1 },
    signal: new AbortController().signal,
  })
  const shown = async (): Promise<LlmProvider> => {
    const found = (await provider.listProviders({})).find(({ id }) => id === providerId)
    if (found === undefined) throw new Error('no provider')
    return found
  }
  const save = async (over: { quota?: AccountQuota | null; apiKey?: string }) => {
    const { addonId, id, name, providerType, providerConfig } = await shown()
    const { apiKey, ...rest } = over
    return provider.saveProvider({
      addonId,
      id,
      name,
      providerType,
      providerConfig: { ...providerConfig, ...(apiKey === undefined ? {} : { apiKey }) },
      ...rest,
    })
  }
  return {
    provider,
    accounts,
    wire,
    one,
    two,
    home,
    save,
    shown,
    sent: () => sent,
    ask: (profile: LlmCallRequest['profile'] = one) => client.generate(request(profile), 5_000),
    stream: (profile: LlmCallRequest['profile'] = one) =>
      client.openStream(request(profile), { connectTimeoutMs: 1_000, firstTokenTimeoutMs: 1_000 }),
  }
}

describe('a request to a service online', () => {
  it('is counted by the account, whichever profile asks, and stops at the free quota', async () => {
    const s = await setup()
    await s.save({ quota: free(daily(), daily(TOKENS)) })
    expect(await s.ask(s.one)).toMatchObject({ ok: true })
    expect(await s.ask(s.two)).toMatchObject({ ok: true })
    expect(await s.shown()).toMatchObject({
      quota: { freeOnly: true },
      quotaState: { windows: [{ used: 2, resetsAt: MIDNIGHT }, { used: 30 }], resting: true },
    })
    expect(await s.ask(s.two)).toMatchObject({ ok: false, code: 'rate-limited' })
    expect(s.sent()).toBe(2)
    expect(await s.accounts.of(s.one)).toMatchObject({ resting: true, restingUntil: MIDNIGHT })
  })

  it('a limit of one model leaves the others alone', async () => {
    const s = await setup()
    await s.save({ quota: free(daily({ limit: 1, scope: 'big' }), daily({ limit: 5 })) })
    await s.ask(s.one)
    expect(await s.ask(s.one)).toMatchObject({ code: 'rate-limited' })
    expect(await s.ask(s.two)).toMatchObject({ ok: true })
    expect(await s.accounts.of(s.two)).toMatchObject({ resting: false })
  })

  it('for a free quota that nobody declared is never sent', async () => {
    const s = await setup()
    await s.save({ quota: free() })
    expect(await s.ask()).toMatchObject({ ok: false, code: 'rate-limited' })
    expect(s.sent()).toBe(0)
    expect(await s.accounts.quotaMissing(s.one)).toBe(true)
  })

  it('that is turned away with "too many requests" makes the account rest', async () => {
    const s = await setup()
    s.wire.status = 429
    s.wire.headers = { 'retry-after': '60' }
    expect(await s.ask()).toMatchObject({ code: 'rate-limited' })
    expect(await s.accounts.of(s.two)).toMatchObject({
      resting: true,
      restingUntil: NOW + 60_000,
    })
  })

  it('refused for another reason counts as a request and costs no tokens', async () => {
    const s = await setup()
    await s.save({ quota: free(daily(), daily(TOKENS)) })
    s.wire.status = 400
    await s.ask()
    expect(await s.shown()).toMatchObject({
      quotaState: { windows: [{ used: 1 }, { used: 0 }], resting: false },
    })
  })

  it('that is streamed is counted when it ends, and a refusal opens nothing', async () => {
    const s = await setup()
    await s.save({ quota: free(daily(), daily(TOKENS)) })
    const opened = await s.stream()
    if (opened.kind !== 'open') throw new Error(`not open: ${JSON.stringify(opened)}`)
    let text = ''
    for await (const one of opened.chunks) if (one.kind === 'token') text += one.text
    expect(text).toBe('ok')
    expect(await s.shown()).toMatchObject({
      quotaState: { windows: [{ used: 1 }, { used: 15 }] },
    })
    s.wire.status = 429
    expect(await s.stream()).toMatchObject({ kind: 'provider-error', code: 'rate-limited' })
    expect(await s.shown()).toMatchObject({ quotaState: { resting: true } })
  })

  it('to a machine of the house is no account', async () => {
    const s = await setup()
    expect(await s.ask(s.home)).toMatchObject({ ok: true })
    expect(await s.accounts.of(s.home)).toMatchObject({ resting: false, usesYourData: false })
  })
})

describe('what an administrator says of the quota', () => {
  it('stays over a save that does not name it, and null clears it', async () => {
    const s = await setup()
    await s.save({ quota: free(daily()) })
    expect(await s.save({})).toMatchObject({ quota: { windows: [{ limit: 2 }] } })
    expect(await s.save({ quota: null })).toMatchObject({ quota: null })
  })

  it('a free quota is taken to be paid for with the data, until they say it is not', async () => {
    const s = await setup()
    expect(await s.save({ quota: free(daily()) })).toMatchObject({ usesYourData: true })
    const { id, addonId, name, providerType, providerConfig } = await s.shown()
    const same = { id, addonId, name, providerType, providerConfig }
    expect(await s.provider.saveProvider({ ...same, usesYourData: false })).toMatchObject({
      usesYourData: false,
      quota: { freeOnly: true },
    })
  })

  it('is refused for a provider at home', async () => {
    const s = await setup()
    await expect(
      s.provider.saveProvider({
        addonId: 'ai',
        providerType: 'lmstudio',
        name: 'Box',
        providerConfig: { baseUrl: 'http://box.lan:1234/v1' },
        quota: free(daily()),
      }),
    ).rejects.toThrow('at home')
  })

  it('another key is another account: the count starts anew; the same key keeps it', async () => {
    const s = await setup()
    await s.save({ quota: free(daily()) })
    await s.ask()
    expect(await s.save({})).toMatchObject({ quotaState: { windows: [{ used: 1 }] } })
    expect(await s.save({ apiKey: 'k-two' })).toMatchObject({
      quotaState: { windows: [{ used: 0 }] },
    })
  })
})
