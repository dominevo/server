/**
 * `POST /addon/ai/chat` over a real socket (planning#1563): what reaches the model, what comes back
 * line by line, what is refused before anything is sent, and that nobody's model keeps running.
 */

import type { AiAssistChat } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatRequestSchema } from '../assist/chat-contract.js'
import { chatPlaneOptions } from '../assist/chat-plane.js'
import type { StreamChunk } from '../stream/model-stream.js'
import {
  ALICE,
  type AssistWorldOptions,
  BOB,
  CLOUD_PROFILE,
  LOCAL_PROFILE,
  requestId,
  type StreamScript,
  storedText,
  verdictOf,
} from './support/assist-world.js'
import {
  type ChatRequestBody,
  type ChatWorld,
  deviceHeaders,
  linesOf,
  makeChatWorld,
  markOf,
  personHeaders,
  says,
  saysThenHangs,
  tokenHeaders,
  yesTo,
} from './support/chat-world.js'
import { SEES } from './support/profile.js'

const open: ChatWorld[] = []
async function world(
  options: AssistWorldOptions & { readonly pingMs?: number } = {},
): Promise<ChatWorld> {
  const c = await makeChatWorld({ stream: says(['Hel', 'lo.']), ...options })
  open.push(c)
  return c
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()))
})

function ask(overrides: Partial<ChatRequestBody> = {}): ChatRequestBody {
  return {
    requestId: requestId(),
    instructions: 'Answer briefly.',
    turns: [
      { role: 'person', text: 'What is a heat pump?' },
      { role: 'assistant', text: 'It moves heat.' },
      { role: 'person', text: 'And in winter?' },
    ],
    languages: ['en'],
    acceptedReach: 'hub-local',
    ...overrides,
  }
}

async function offerOf(c: ChatWorld): Promise<AiAssistChat> {
  const read = await c.w.provider.getAvailability({ caller: ALICE })
  if (read.state !== 'available' || read.chat === undefined) throw new Error('no chat offered')
  return read.chat
}

async function people(c: ChatWorld) {
  return c.w.usage.rollupPeople({})
}

describe('chat: what is offered', () => {
  it('names the bounds of the policy, where the text goes, and no address', async () => {
    const c = await world()
    const chat = await offerOf(c)
    expect(chat).toEqual({
      maxTurns: 40,
      maxTotalChars: 6000,
      maxOutputChars: 4000,
      text: [
        {
          reach: 'hub-local',
          destinationId: expect.stringMatching(/^[0-9a-f]{32}$/),
          provider: 'Ollama',
          usesYourData: false,
          owner: 'house',
          resting: false,
          restingUntil: null,
        },
      ],
      models: [
        {
          id: expect.stringMatching(/^m-[0-9a-f]{30}$/),
          label: 'test profile',
          reach: 'hub-local',
          destinationId: expect.stringMatching(/^[0-9a-f]{32}$/),
          provider: 'Ollama',
          usesYourData: false,
          owner: 'house',
          images: null,
          abilities: ['chat'],
          features: ['home-questions', 'home-changes'],
          contextTokens: null,
        },
      ],
      images: null,
      imagesUnavailable: 'no-vision-model',
      tools: [],
    })
    expect(JSON.stringify(chat)).not.toContain('ollama.lan')
  })

  it('the destination id moves with the server, and is not the one administrators see', async () => {
    const c = await world()
    const idOf = async () => (await offerOf(c)).text[0]?.destinationId
    const before = await idOf()
    expect(await idOf()).toBe(before)
    const verdict = verdictOf(await c.w.provider.getPolicy({}))
    expect(verdict.destination?.fingerprint).not.toContain(before)
    await c.w.putProfile({ ...LOCAL_PROFILE, baseUrl: 'http://other.lan:11434/v1' })
    expect(await idOf()).not.toBe(before)
  })

  it('a model that sees pictures is offered for them, with what one request may carry', async () => {
    const c = await world({ profile: { ...LOCAL_PROFILE, abilities: SEES } })
    const chat = await offerOf(c)
    const limits = {
      maxPerRun: 4,
      maxBytes: 2 * 1024 * 1024,
      maxTotalBytes: 8 * 1024 * 1024,
      mimeTypes: ['image/jpeg'],
    }
    expect(chat.images).toEqual({ ...chat.text[0], label: chat.models?.[0]?.label, ...limits })
    expect(chat.models?.[0]).toMatchObject({ images: limits, abilities: ['chat', 'pictures'] })
    expect(chat).not.toHaveProperty('imagesUnavailable')
  })

  it('a model that runs on a node offers the rest and no chat, and a chat is refused', async () => {
    const c = await world({
      profile: {
        id: 'p',
        kind: 'managed-local',
        baseUrl: undefined,
        runtime: {
          nodeId: 'agent-1',
          engine: 'llama-cpp',
          model: { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' },
        },
      },
    })
    const read = await c.w.provider.getAvailability({ caller: ALICE })
    expect(read.state).toBe('available')
    expect(read).not.toHaveProperty('chat')
    expect(await linesOf(await c.post({ request: ask() }))).toEqual([
      { type: 'error', failure: 'unavailable', reason: 'hub-not-configured' },
    ])
    expect(c.w.streams).toHaveLength(0)
  })

  it('nor does a model of a device, although the hub can say where its text goes', async () => {
    const c = await world({
      profile: {
        id: 'p',
        kind: 'apple-foundation',
        providerType: 'apple-foundation',
        baseUrl: undefined,
        model: 'apple-system',
        providerConfig: { nodeId: 'node-1' },
      },
      appleNodes: {
        get: () => ({
          state: 'available',
          osVersion: '26.0',
          contextSize: 4096,
          languages: ['en'],
          imageInput: false,
        }),
      },
    })
    const read = await c.w.provider.getAvailability({ caller: ALICE })
    expect(read.state).toBe('available')
    expect(read).not.toHaveProperty('chat')
    expect(await linesOf(await c.post({ request: ask() }))).toEqual([
      { type: 'error', failure: 'unavailable', reason: 'hub-not-configured' },
    ])
  })
})

describe('chat: an answer', () => {
  it('arrives as phases, text and done, uncompressed', async () => {
    const c = await world()
    const response = await c.post({ request: ask() })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8')
    expect(response.headers.get('content-encoding')).toBe('identity')
    expect(response.headers.get('cache-control')).toBe('no-store, no-transform')
    expect(await linesOf(response)).toEqual([
      { type: 'phase', phase: 'thinking' },
      { type: 'phase', phase: 'writing' },
      { type: 'text', delta: 'Hel' },
      { type: 'text', delta: 'lo.' },
      {
        type: 'done',
        truncated: false,
        reach: 'hub-local',
        model: { id: expect.stringMatching(/^m-/), label: 'test profile' },
        usage: { inputTokens: 30, outputTokens: 12 },
      },
    ])
  })

  it('sends every turn as its own message, once, and follows no redirect', async () => {
    const c = await world()
    await linesOf(await c.post({ request: ask() }))
    expect(c.w.streams).toHaveLength(1)
    const sent = c.w.streams[0]
    expect(sent?.history).toEqual([
      { role: 'user', text: 'What is a heat pump?' },
      { role: 'assistant', text: 'It moves heat.' },
    ])
    expect(sent?.prompt).toBe('And in winter?')
    expect(sent?.system).toContain('Answer briefly.')
    expect(sent?.noRedirect).toBe(true)
    expect(sent?.retry).toEqual({ enabled: false, maxAttempts: 1 })
  })

  it('says "thinking" while the model has said nothing yet', async () => {
    const held = saysThenHangs([])
    const c = await world({ stream: held.script })
    const response = await c.post({ request: ask() })
    const reader = response.body?.getReader()
    const first = await reader?.read()
    expect(Buffer.from(first?.value ?? []).toString()).toBe('{"type":"phase","phase":"thinking"}\n')
    await reader?.cancel()
  })

  it('never splits a character between two lines', async () => {
    const smile = '\u{1F600}'
    const c = await world({ stream: says(['a', smile.charAt(0), `${smile.charAt(1)}b`]) })
    const lines = await linesOf(await c.post({ request: ask() }))
    const deltas = lines.filter((l) => l['type'] === 'text').map((l) => l['delta'])
    expect(deltas).toEqual(['a', `${smile}b`])
  })

  it('writes a ping while nothing else is sent', async () => {
    const held = saysThenHangs([])
    const c = await world({ stream: held.script, pingMs: 15 })
    const response = await c.post({ request: ask() })
    const reader = response.body?.getReader()
    let text = ''
    while (!text.includes('"ping"')) {
      const piece = await reader?.read()
      if (piece === undefined || piece.done) break
      text += Buffer.from(piece.value).toString()
    }
    expect(text).toContain('{"type":"ping"}\n')
    await reader?.cancel()
  })

  it('is cut at the length asked for, says so, and stops the model', async () => {
    const held = saysThenHangs(['0123456789', 'abc'])
    const c = await world({ stream: held.script })
    const lines = await linesOf(await c.post({ request: ask({ maxOutputChars: 12 }) }))
    expect(lines.filter((l) => l['type'] === 'text').map((l) => l['delta'])).toEqual([
      '0123456789',
      'ab',
    ])
    expect(lines.at(-1)).toMatchObject({ type: 'done', truncated: true })
    expect(held.signals[0]?.aborted).toBe(true)
  })

  it('a model that fails half way ends in an error, never in done', async () => {
    const c = await world({
      stream: () => ({
        kind: 'open',
        chunks: (async function* (): AsyncGenerator<StreamChunk> {
          yield { kind: 'token', text: 'Half' }
          yield { kind: 'failed', code: 'unavailable', message: 'gone' }
        })(),
      }),
    })
    const lines = await linesOf(await c.post({ request: ask() }))
    expect(lines.at(-1)).toEqual({ type: 'error', failure: 'error' })
  })

  it('takes the next piece from the model only when the reader has the last one', async () => {
    const pulled: string[] = []
    const c = await world({
      stream: () => ({
        kind: 'open',
        chunks: (async function* (): AsyncGenerator<StreamChunk> {
          for (const text of ['one', 'two', 'three']) {
            pulled.push(text)
            yield { kind: 'token', text }
          }
        })(),
      }),
    })
    const leaving = new AbortController()
    const run = c.w.runner.chat({
      caller: ALICE,
      ticket: null,
      pictures: new Map(),
      request: ChatRequestSchema.parse(ask()),
      signal: leaving.signal,
      sink: {
        started: () => undefined,
        writing: () => undefined,
        text: () => new Promise<void>(() => undefined),
      },
    })
    await vi.waitFor(() => expect(pulled).toEqual(['one']))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(pulled).toEqual(['one'])
    leaving.abort()
    expect(await run).toMatchObject({ status: 'cancelled' })
  })

  it('writes one usage row: person, app, tokens, and nothing that was said', async () => {
    const c = await world({ stream: says(['SENTINEL-ANSWER']) })
    await linesOf(
      await c.post({
        request: ask({
          instructions: 'SENTINEL-INSTRUCTIONS',
          turns: [{ role: 'person', text: 'SENTINEL-TURN' }],
        }),
      }),
    )
    await vi.waitFor(async () => expect(await people(c)).toHaveLength(1))
    expect(await people(c)).toEqual([
      expect.objectContaining({
        userId: 'alice',
        appId: 'chat',
        calls: 1,
        okCalls: 1,
        inputTokens: 30,
        outputTokens: 12,
      }),
    ])
    expect(storedText(c.w.world)).not.toContain('SENTINEL')
    expect(JSON.stringify(c.w.logs)).not.toContain('SENTINEL')
  })
})

describe('chat: refused before anything is sent', () => {
  it('the hub is asked to admit only people who hold the feature, by no other way in', async () => {
    const { w } = await world()
    const { handler: _handler, ...options } = chatPlaneOptions({
      runner: w.runner,
      logger: w.logger,
    })
    expect(options).toEqual({
      prefix: 'chat',
      access: 'authenticated',
      feature: 'ai.assist',
      // What the conversation reads of the home, it reads as them.
      actsForPerson: true,
    })
  })

  it('a caller the hub names nobody for, a device credential, and a token', async () => {
    const c = await world()
    const nobody = await c.post({ request: ask(), headers: {} })
    expect(nobody.status).toBe(401)
    expect(await nobody.json()).toEqual({
      type: 'error',
      failure: 'unavailable',
      reason: 'hub-not-permitted',
    })
    const device = await c.post({ request: ask(), headers: deviceHeaders('alice') })
    expect(device.status).toBe(403)
    const token = await c.post({ request: ask(), headers: tokenHeaders('alice') })
    expect(token.status).toBe(403)
    // Refused for who it is, before its body is looked at.
    const unread = await c.post({
      raw: { contentType: 'text/plain', body: 'not a form' },
      headers: deviceHeaders('alice'),
    })
    expect(unread.status).toBe(403)
    expect(c.w.streams).toHaveLength(0)
  })

  it('the turns and the instructions count together, to the character', async () => {
    const c = await world({ policy: { maxInputChars: 200 } })
    const at = (chars: number) =>
      ask({
        instructions: 'i'.repeat(50),
        turns: [
          { role: 'person', text: 'a'.repeat(50) },
          { role: 'assistant', text: 'b'.repeat(50) },
          { role: 'person', text: 'c'.repeat(chars) },
        ],
      })
    expect((await linesOf(await c.post({ request: at(50) }))).at(-1)).toMatchObject({
      type: 'done',
    })
    const over = await c.post({ request: at(51) })
    expect(over.status).toBe(200)
    expect(await linesOf(over)).toEqual([
      {
        type: 'error',
        failure: 'too-long',
        limits: { contextTokens: null, maxInputChars: 200, maxOutputChars: 4000, maxBatch: 20 },
      },
    ])
    expect(c.w.streams).toHaveLength(1)
  })

  it('turns sent as one message count as the app counted them, never one character more', async () => {
    const c = await world({ policy: { maxInputChars: 200 } })
    const at = (last: string) =>
      ask({
        instructions: '',
        turns: [
          ...Array.from({ length: 39 }, () => ({ role: 'person', text: 'aaaaa' })),
          { role: 'person', text: last },
        ],
      })
    const fits = await linesOf(await c.post({ request: at('bbbbb') }))
    expect(fits.at(-1)).toMatchObject({ type: 'done' })
    expect(await linesOf(await c.post({ request: at('bbbbbb') }))).toEqual([
      expect.objectContaining({ failure: 'too-long' }),
    ])
  })

  it('more turns than the hub takes are too long: it drops none', async () => {
    const c = await world()
    const turns = Array.from({ length: 41 }, (_, i) => ({
      role: i % 2 === 0 ? 'person' : 'assistant',
      text: 'x',
    }))
    const lines = await linesOf(await c.post({ request: ask({ turns }) }))
    expect(lines).toEqual([expect.objectContaining({ failure: 'too-long' })])
    const ok = await linesOf(await c.post({ request: ask({ turns: turns.slice(2) }) }))
    expect(ok.at(-1)).toMatchObject({ type: 'done' })
  })

  it('an online model needs the consent for THAT destination', async () => {
    const c = await world({ profile: CLOUD_PROFILE, online: true })
    const [text] = (await offerOf(c)).text
    if (text === undefined) throw new Error('no destination')
    const needed = {
      type: 'error',
      failure: 'consent-needed',
      reach: 'hub-cloud',
      for: 'text',
      destinations: [{ ...text, isNew: true }],
    }
    for (const request of [
      ask(),
      ask({ acceptedReach: 'hub-cloud' }),
      ask({ accepted: [{ destinationId: 'somewhere-else', usesYourData: false }] }),
      // The mark it was agreed to under is another one.
      ask({ accepted: [{ destinationId: text.destinationId, usesYourData: true }] }),
    ]) {
      expect(await linesOf(await c.post({ request }))).toEqual([needed])
    }
    expect(c.w.streams).toHaveLength(0)
    const agreed = ask({
      turns: [{ role: 'person', text: 'What is a heat pump?' }],
      acceptedReach: 'hub-cloud',
      accepted: [markOf(text)],
    })
    expect((await linesOf(await c.post({ request: agreed }))).at(-1)).toMatchObject({
      type: 'done',
      reach: 'hub-cloud',
    })
  })

  it('a picture is refused, whatever turn it is on', async () => {
    const c = await world()
    const request = ask({
      turns: [
        { role: 'person', text: 'Look', images: ['photo-1'] },
        { role: 'assistant', text: 'Yes' },
        { role: 'person', text: 'And?' },
      ],
    })
    const response = await c.post({ request, images: { 'photo-1': new Uint8Array([1, 2]) } })
    expect(response.status).toBe(200)
    expect(await linesOf(response)).toEqual([{ type: 'error', failure: 'images-not-supported' }])
    expect(c.w.streams).toHaveLength(0)
  })

  it.each<[string, unknown, Readonly<Record<string, Uint8Array>>]>([
    ['a field the contract does not name', { ...ask(), system: 'x' }, {}],
    ['a tool', { ...ask(), tools: ['x'] }, {}],
    [
      'a last turn that is not the person’s',
      ask({ turns: [{ role: 'assistant', text: 'x' }] }),
      {},
    ],
    ['a name with no part', ask({ turns: [{ role: 'person', text: 'x', images: ['a'] }] }), {}],
    ['a part that no turn names', ask(), { a: new Uint8Array([1]) }],
    [
      'a picture on a turn of the assistant',
      ask({
        turns: [
          { role: 'assistant', text: 'x', images: ['a'] },
          { role: 'person', text: 'x' },
        ],
      }),
      { a: new Uint8Array([1]) },
    ],
  ])('%s', async (_name, request, images) => {
    const c = await world()
    expect(await linesOf(await c.post({ request, images }))).toEqual([
      { type: 'error', failure: 'error' },
    ])
    expect(c.w.streams).toHaveLength(0)
    expect(c.w.logs.some((l) => /not of the contract/.test(l.message))).toBe(true)
  })

  it('a body that is not a form, and one that is too big', async () => {
    const c = await world()
    const json = await c.post({ raw: { contentType: 'application/json', body: '{}' } })
    expect(await linesOf(json)).toEqual([{ type: 'error', failure: 'error' }])
    const big = await c.post({
      request: ask(),
      images: { a: new Uint8Array(11 * 1024 * 1024) },
    })
    expect(big.status).toBe(413)
    expect(await big.json()).toMatchObject({ type: 'error', failure: 'too-long' })
  })

  it('the person’s own bounds: runs per minute as 429, one at a time as busy', async () => {
    const c = await world({ policy: { runsPerMinute: 1 } })
    await linesOf(await c.post({ request: ask() }))
    const limited = await c.post({ request: ask() })
    expect(limited.status).toBe(429)
    expect(await limited.json()).toEqual({
      type: 'error',
      failure: 'limit-reached',
      retryAfterMs: 60_000,
      limit: 'runs-per-minute',
    })

    const held = saysThenHangs(['x'])
    const b = await world({ stream: held.script })
    const first = await b.post({ request: ask() })
    expect(await linesOf(await b.post({ request: ask() }))).toEqual([
      { type: 'error', failure: 'busy' },
    ])
    await first.body?.cancel()
  })
})

describe('chat: what a run costs the day', () => {
  /** The one usage row, once the run is accounted. */
  const spent = async (c: ChatWorld) => {
    await vi.waitFor(() => expect(c.w.world.tables.get('usage')?.size).toBe(1))
    return [...(c.w.world.tables.get('usage')?.values() ?? [])].map((row) => row.data)[0]
  }

  it('stopping a model that is still thinking costs the most it could have written', async () => {
    const held = saysThenHangs([])
    const c = await world({
      profile: CLOUD_PROFILE,
      online: true,
      stream: held.script,
      policy: { dailyTokensPerPerson: 1000 },
    })
    const online = { acceptedReach: 'hub-cloud', accepted: await yesTo(c) }
    const leaving = new AbortController()
    const response = await c.post({
      request: ask({ ...online, maxOutputChars: 1500 }),
      signal: leaving.signal,
    })
    expect(response.status).toBe(200)
    leaving.abort()
    expect(await spent(c)).toMatchObject({ ok: false, outputTokens: 1500 })
    const next = await c.post({ request: ask(online) })
    expect(next.status).toBe(429)
    expect(await next.json()).toEqual({
      type: 'error',
      failure: 'limit-reached',
      // 10:00 UTC: until the day turns.
      retryAfterMs: 14 * 60 * 60 * 1000,
      limit: 'tokens-per-day',
    })
    // Another person's day is their own.
    expect((await c.post({ request: ask(online), headers: personHeaders('bob') })).status).toBe(200)
  })

  it.each<[string, StreamScript]>([
    ['cut at its length', says(['0123456789', 'abc'])],
    [
      'broken off half way',
      () => ({
        kind: 'open',
        chunks: (async function* (): AsyncGenerator<StreamChunk> {
          yield { kind: 'token', text: 'Half' }
          yield { kind: 'failed', code: 'unavailable', message: 'gone' }
        })(),
      }),
    ],
    [
      'a stream that throws',
      () => ({
        kind: 'open',
        chunks: (async function* (): AsyncGenerator<StreamChunk> {
          yield { kind: 'token', text: 'Half' }
          throw new Error('SENTINEL-THROWN')
        })(),
      }),
    ],
    ['no first word in time', () => ({ kind: 'first-token-timeout', timeoutMs: 1 })],
  ])('so does an answer nobody reported the tokens of: %s', async (_name, stream) => {
    const c = await world({ stream })
    await linesOf(await c.post({ request: ask({ maxOutputChars: 12 }) }))
    const row = await spent(c)
    expect(row).toMatchObject({ outputTokens: 12 })
    expect(Number(row?.['inputTokens'])).toBeGreaterThan(0)
    expect(JSON.stringify(c.w.logs)).not.toContain('SENTINEL')
  })

  it('a service that reported its tokens is believed, also for an empty answer', async () => {
    const c = await world({
      stream: says([' '], { inputTokens: 30, outputTokens: 700, truncated: false }),
    })
    expect((await linesOf(await c.post({ request: ask() }))).at(-1)).toMatchObject({
      type: 'error',
    })
    expect(await spent(c)).toMatchObject({ inputTokens: 30, outputTokens: 700 })
  })

  it.each<[string, StreamScript]>([
    ['nobody accepted the connection', () => ({ kind: 'connect-timeout', timeoutMs: 1 })],
    ['there is no way to the service', () => ({ kind: 'network', message: 'x' })],
    [
      'the service turned it away',
      (_request, opts) => {
        opts.onConnected?.()
        return { kind: 'provider-error', code: 'rate-limited', message: 'x' }
      },
    ],
  ])('a run that never reached the model costs nothing: %s', async (_name, stream) => {
    const c = await world({ stream })
    await linesOf(await c.post({ request: ask() }))
    expect(await spent(c)).toMatchObject({ ok: false, inputTokens: 0, outputTokens: 0 })
  })

  /** A gateway that gives up on a model at work: the model worked, and nobody says how much. */
  it.each([
    [5_000, true, 12],
    [4_999, true, 0],
    [60_000, false, 0],
  ])('an outage said after %i ms, connected: %s, costs %i tokens of answer', async (ms, connected, cost) => {
    const worlds: ChatWorld[] = []
    const c = await world({
      stream: (_request, opts) => {
        if (connected) opts.onConnected?.()
        worlds[0]?.w.advance(ms)
        return { kind: 'provider-error', code: 'unavailable', message: 'x' }
      },
    })
    worlds.push(c)
    await linesOf(await c.post({ request: ask({ maxOutputChars: 12 }) }))
    expect(await spent(c)).toMatchObject({ errorCode: 'unavailable', outputTokens: cost })
  })

  it('nor does one stopped while it was still connecting', async () => {
    const c = await world({ stream: () => new Promise<never>(() => undefined) })
    const leaving = new AbortController()
    const response = await c.post({ request: ask(), signal: leaving.signal })
    expect(response.status).toBe(200)
    leaving.abort()
    expect(await spent(c)).toMatchObject({ inputTokens: 0, outputTokens: 0 })
  })

  it('an answer that takes ten minutes is ended as an error, and the model told', async () => {
    const overdue = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      expect(ms).toBe(10 * 60 * 1000)
      return overdue.signal
    })
    try {
      const held = saysThenHangs(['x'])
      const c = await world({ stream: held.script })
      const response = await c.post({ request: ask({ maxOutputChars: 50 }) })
      await vi.waitFor(() => expect(held.signals).toHaveLength(1))
      overdue.abort()
      expect((await linesOf(response)).at(-1)).toEqual({ type: 'error', failure: 'error' })
      expect(held.signals[0]?.aborted).toBe(true)
      expect(await spent(c)).toMatchObject({ errorCode: 'timeout', outputTokens: 50 })
    } finally {
      timeout.mockRestore()
    }
  })
})

describe('chat: a model is never left running', () => {
  it('a client that closes the request stops it, frees the place, and is one usage row', async () => {
    const held = saysThenHangs(['One'])
    const c = await world({ stream: held.script })
    const leaving = new AbortController()
    const response = await c.post({ request: ask(), signal: leaving.signal })
    const reader = response.body?.getReader()
    await reader?.read()
    await vi.waitFor(() => expect(held.signals).toHaveLength(1))
    expect(held.signals[0]?.aborted).toBe(false)
    leaving.abort()
    await vi.waitFor(() => expect(held.signals[0]?.aborted).toBe(true))
    await vi.waitFor(async () => expect(await people(c)).toHaveLength(1))
    expect((await people(c))[0]).toMatchObject({ calls: 1, okCalls: 0 })
    // The place is free again: the next run of the same person is not `busy`.
    const next = await c.post({ request: ask() })
    const again = await next.body?.getReader().read()
    expect(Buffer.from(again?.value ?? []).toString()).toContain('thinking')
  })

  it('aiAssist.cancel stops it and the answer ends with a word; another person cannot', async () => {
    const held = saysThenHangs(['One'])
    const c = await world({ stream: held.script })
    const request = ask()
    const response = await c.post({ request })
    await vi.waitFor(() => expect(held.signals).toHaveLength(1))
    await c.w.provider.cancel({ requestId: request.requestId, caller: BOB })
    expect(held.signals[0]?.aborted).toBe(false)
    await c.w.provider.cancel({ requestId: request.requestId, caller: ALICE })
    expect((await linesOf(response)).at(-1)).toEqual({ type: 'error', failure: 'cancelled' })
    expect(held.signals[0]?.aborted).toBe(true)
  })

  it('two people chat at once, each with their own row', async () => {
    const c = await world()
    await Promise.all(
      ['alice', 'bob'].map(async (who) =>
        linesOf(await c.post({ request: ask(), headers: personHeaders(who) })),
      ),
    )
    await vi.waitFor(async () => expect(await people(c)).toHaveLength(2))
  })
})
