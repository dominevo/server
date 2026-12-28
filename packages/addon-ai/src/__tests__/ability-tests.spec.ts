/**
 * The test of an ability (planning#1665), through the `llm` surface an administrator calls: a fixed
 * question about a fixture, and what its answer makes of the ability.
 */
import type { LlmErrorCode, LlmGenerateResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { AbilityTests } from '../abilities/run-ability-test.js'
import { DefaultsStore } from '../defaults-store.js'
import type { LlmCallRequest, LlmClient } from '../client/llm-client.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import type { StreamChunk } from '../stream/model-stream.js'
import type { UsageRowInput } from '../usage/usage-port.js'
import { NO_ACCOUNTS } from './support/accounts.js'
import { makeAiRecords } from './support/fake-records.js'
import { createTestLogger } from './support/logger.js'
import { makeProfile } from './support/profile.js'
import { putProfile } from './support/put-profile.js'
import { QUIET_WATCH } from './support/quiet-watch.js'

const HOME = 'http://box.lan:1234/v1'
const ONLINE = 'https://api.example.com/v1'

interface Said {
  readonly text: string
  readonly truncated: boolean
}
type Reply = string | Said | { readonly code: LlmErrorCode }

async function* chunksOf({ text, truncated }: Said): AsyncIterable<StreamChunk> {
  yield { kind: 'token', text }
  yield { kind: 'end', inputTokens: 9, outputTokens: 2, truncated }
}

async function setup(reply: Reply | (() => Promise<Reply>), baseUrl = HOME) {
  const { records } = await makeAiRecords()
  const { logger, entries } = createTestLogger()
  const store = ProfileStore.of(records, logger)
  await putProfile(store, makeProfile({ id: 'p', model: 'm-one', baseUrl }))
  const asked: LlmCallRequest[] = []
  const rows: UsageRowInput[] = []
  const client: LlmClient = {
    supports: () => true,
    generate: async (): Promise<LlmGenerateResult> => {
      throw new Error('this one streams')
    },
    openStream: async (request) => {
      asked.push(request)
      const said = typeof reply === 'function' ? await reply() : reply
      if (typeof said === 'object' && 'code' in said) {
        return { kind: 'provider-error', code: said.code, message: 'SAID-BY-THE-SERVICE' }
      }
      const whole = typeof said === 'string' ? { text: said, truncated: false } : said
      return { kind: 'open', chunks: chunksOf(whole) }
    },
  }
  const { provider } = buildLlmProvider({
    accounts: NO_ACCOUNTS,
    watch: QUIET_WATCH,
    store,
    defaults: DefaultsStore.of(records),
    client,
    usage: {
      record: async (row) => {
        rows.push(row)
      },
      rollup: async () => [],
    },
    logger,
  })
  const test = (ability: 'chat' | 'pictures', confirmOnline?: boolean) =>
    provider.runAbilityTest({
      addonId: 'ai',
      profileId: 'p',
      ability,
      ...(confirmOnline === undefined ? {} : { confirmOnline }),
    })
  const state = async (ability: string) =>
    (await store.getById('p'))?.abilities.find((one) => one.ability === ability)
  return { provider, store, asked, rows, test, state, entries }
}

describe('the test of an ability', () => {
  it('a pass proves what was only declared, and switches it on', async () => {
    const s = await setup('It is a 7.')
    await s.provider.declareAbility({
      addonId: 'ai',
      profileId: 'p',
      ability: 'pictures',
      on: true,
    })
    expect(await s.state('pictures')).toMatchObject({ origin: 'declared', on: false })
    expect(await s.test('pictures')).toMatchObject({
      status: 'done',
      test: { outcome: 'passed', model: 'm-one' },
      state: { ability: 'pictures', origin: 'tested', on: true },
    })
    expect(await s.state('pictures')).toMatchObject({ origin: 'tested', on: true })
  })

  it('another answer is a failure, and switches off what a table said', async () => {
    const s = await setup('A cat on a sofa.')
    expect(await s.test('pictures')).toMatchObject({
      test: { outcome: 'failed', reason: 'wrong-answer' },
      state: { on: false },
    })
    expect(await s.state('chat')).toMatchObject({ origin: 'table', on: true })
    expect(await s.test('chat')).toMatchObject({ state: { origin: 'table', on: false } })
    expect(await s.state('chat')).toMatchObject({ on: false })
  })

  it('sends a fixture and nothing else: no function, no turn before, no word of the home', async () => {
    const s = await setup('7')
    await s.test('pictures')
    await s.test('chat')
    const [pictures, chat] = s.asked
    expect(Object.keys(pictures ?? {}).sort()).toEqual([
      'images',
      'maxTokens',
      'noRedirect',
      'profile',
      'prompt',
      'retry',
      'signal',
      'system',
    ])
    expect(pictures?.images).toMatchObject([{ mimeType: 'image/png' }])
    expect(chat?.images).toBeUndefined()
  })

  it('keeps an outcome and a code, never what the model or the service said', async () => {
    const s = await setup('SAID-BY-THE-MODEL')
    await s.test('chat')
    const kept = JSON.stringify([await s.state('chat'), s.rows, s.entries])
    expect(kept).not.toContain('SAID-BY')
    expect(s.rows).toMatchObject([
      { consumer: 'ability-test', profileId: 'p', ok: true, inputTokens: 9, outputTokens: 2 },
    ])
    const refused = await setup({ code: 'bad-request' })
    expect(await refused.test('pictures')).toEqual({ status: 'refused', reason: 'not-supported' })
    expect(JSON.stringify([refused.rows, refused.entries])).not.toContain('SAID-BY')
  })
})

describe('a test that is refused', () => {
  it('a service online is asked only when the administrator said so', async () => {
    const s = await setup('lighthouse', ONLINE)
    expect(await s.test('chat')).toEqual({ status: 'refused', reason: 'confirm-needed' })
    expect(await s.test('chat', false)).toEqual({ status: 'refused', reason: 'confirm-needed' })
    expect(s.asked).toEqual([])
    expect(await s.test('chat', true)).toMatchObject({ status: 'done' })
  })

  const NO_ANSWER: readonly (readonly [LlmErrorCode, string])[] = [
    ['rate-limited', 'busy'],
    ['unavailable', 'unreachable'],
    ['timeout', 'timeout'],
    ['refusal', 'model-refused'],
    ['bad-request', 'not-supported'],
    ['auth', 'error'],
    ['adapter-error', 'error'],
  ]
  it.each(NO_ANSWER)('no answer (%s) says nothing of the ability', async (code, reason) => {
    const s = await setup({ code })
    expect(await s.test('chat')).toEqual({ status: 'refused', reason })
    expect(await s.state('chat')).toMatchObject({ on: true, test: null })
  })

  it.each([
    ['nothing', '', false],
    ['one that was cut before it came to the point', 'Let me think about', true],
  ])('neither does an answer of %s', async (_name, text, truncated) => {
    const s = await setup(async () => ({ text, truncated }))
    expect(await s.test('chat')).toEqual({ status: 'refused', reason: 'no-answer' })
    expect(await s.state('chat')).toMatchObject({ on: true, test: null })
  })

  it('one at a time, and an unknown profile', async () => {
    let answer: (reply: Reply) => void = () => {}
    const s = await setup(
      () =>
        new Promise<Reply>((resolve) => {
          answer = resolve
        }),
    )
    const first = s.test('chat')
    await expect.poll(() => s.asked.length).toBe(1)
    expect(await s.test('chat')).toEqual({ status: 'refused', reason: 'busy' })
    answer('lighthouse')
    expect(await first).toMatchObject({ status: 'done' })
    expect(
      await s.provider.runAbilityTest({ addonId: 'ai', profileId: 'gone', ability: 'chat' }),
    ).toEqual({ status: 'refused', reason: 'profile-missing' })
  })

  it('a node that reports what its model sees is not asked by a picture', async () => {
    const s = await setup('7')
    await putProfile(s.store, makeProfile({ id: 'p', kind: 'apple-foundation', model: 'on-node' }))
    expect(await s.test('pictures', true)).toEqual({ status: 'refused', reason: 'node-reports-it' })
    expect(s.asked).toEqual([])
  })

  it('is not kept for a model that was chosen while it ran', async () => {
    const other = makeProfile({ id: 'p', model: 'm-two', baseUrl: HOME })
    const s = await setup(async () => {
      await putProfile(s.store, other)
      return 'lighthouse'
    })
    expect(await s.test('chat')).toEqual({ status: 'refused', reason: 'model-changed' })
    expect(await s.state('chat')).toMatchObject({ test: null })
  })
})

describe('the ways to ask', () => {
  const profile = makeProfile({ id: 'p', baseUrl: HOME, providerType: 'openai-compatible' })
  const alone = (lock: string | null = null) => {
    const questions: unknown[] = []
    const tests = new AbilityTests({
      store: { getById: async () => profile, setAbility: async () => undefined },
      lockOf: () => lock,
      openStream: async () => ({ kind: 'unsupported' }),
      generate: async (_profile, question) => {
        questions.push(question)
        return {
          ok: true,
          text: 'lighthouse',
          model: 'm',
          usage: { inputTokens: 3, outputTokens: 1 },
          truncated: false,
          latencyMs: 1,
        }
      },
      usage: { record: async () => undefined },
      now: () => 0,
    })
    return {
      questions,
      run: () => tests.run({ profileId: 'p', ability: 'chat', confirmOnline: false }),
    }
  }

  it('a model with no stream is asked for a whole answer', async () => {
    const s = alone()
    expect(await s.run()).toMatchObject({ status: 'done', test: { outcome: 'passed' } })
    expect(s.questions).toHaveLength(1)
  })

  it('a secret that cannot be read now is a refusal, and nothing is asked', async () => {
    const s = alone('locked')
    expect(await s.run()).toEqual({ status: 'refused', reason: 'secret-unavailable' })
    expect(s.questions).toEqual([])
  })
})
