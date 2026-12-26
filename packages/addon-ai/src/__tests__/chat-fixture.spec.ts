/**
 * The fixture given to the app (planning#1563): every kind of line and every refusal, as the REAL
 * route writes them. The file is what this spec produced; a change of the wire fails here, and
 * `npx vitest run src/__tests__/chat-fixture.spec.ts -u` writes it again. Never edited by hand.
 *
 * `unavailable: language-not-supported` is not in it: only a model that declares its languages is
 * asked, those run on a node, and no chat is offered on them.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { StreamChunk } from '../stream/model-stream.js'
import {
  ALICE,
  type AssistWorldOptions,
  CLOUD_PROFILE,
  type StreamScript,
} from './support/assist-world.js'
import {
  type ChatPost,
  type ChatWorld,
  deviceHeaders,
  makeChatWorld,
  says,
  saysThenHangs,
} from './support/chat-world.js'

const SALT = 'fixture-salt'
const ID = '3f2b8c1e-5d4a-4c6b-8e7f-0a1b2c3d4e5f'

interface Recorded {
  readonly name: string
  readonly request: unknown
  readonly status: number
  readonly contentType: string | null
  /** The bytes of the answer, as text. */
  readonly body: string
}

const open: ChatWorld[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()))
})

async function world(options: AssistWorldOptions & { readonly pingMs?: number } = {}) {
  const c = await makeChatWorld({ salt: SALT, stream: says(['Hello', ' there.']), ...options })
  open.push(c)
  return c
}

const ask = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  requestId: ID,
  instructions: 'Answer briefly.',
  turns: [{ role: 'person', text: 'Hello' }],
  languages: ['en'],
  acceptedReach: 'hub-local',
  ...over,
})

async function record(name: string, c: ChatWorld, post: ChatPost): Promise<Recorded> {
  const response = await c.post(post)
  return {
    name,
    request: post.request ?? null,
    status: response.status,
    contentType: response.headers.get('content-type'),
    body: await response.text(),
  }
}

const failsWith =
  (code: 'refusal' | 'rate-limited' | 'unavailable'): StreamScript =>
  () => ({ kind: 'provider-error', code, message: 'the provider said no' })

async function availability(options: AssistWorldOptions) {
  const c = await world(options)
  return c.w.provider.getAvailability({ caller: ALICE })
}

describe('the chat fixture for the app', () => {
  it('is what the route writes', async () => {
    const cloud = { profile: CLOUD_PROFILE, policy: { allowCloud: true } }
    const cloudOffer = await availability(cloud)
    const cloudId =
      cloudOffer.state === 'available' ? cloudOffer.chat?.text.destinationId : undefined
    const runs: Recorded[] = []
    const run = async (
      name: string,
      options: Parameters<typeof world>[0],
      post: ChatPost,
    ): Promise<void> => {
      runs.push(await record(name, await world(options), post))
    }

    await run('done, on a model of the hub', {}, { request: ask() })
    await run('done, on an online model the person agreed to', cloud, {
      request: ask({ acceptedReach: 'hub-cloud', acceptedDestinationId: cloudId }),
    })
    await run(
      'done, no usage reported, cut by the model',
      { stream: says(['Cut'], { inputTokens: 0, outputTokens: 0, truncated: true }) },
      { request: ask() },
    )
    await run(
      'done, cut at the length asked for',
      { stream: says(['0123456789']) },
      { request: ask({ maxOutputChars: 5 }) },
    )
    await run(
      'done, characters beyond the basic plane, one split by the model',
      { stream: says(['\u{1F600}'.charAt(0), `${'\u{1F600}'.charAt(1)} è “ok”\n`]) },
      { request: ask() },
    )
    await run(
      'done, after a ping',
      {
        pingMs: 400,
        stream: () => ({
          kind: 'open',
          chunks: (async function* (): AsyncGenerator<StreamChunk> {
            await new Promise((resolve) => setTimeout(resolve, 600))
            yield { kind: 'token', text: 'Slow' }
            yield { kind: 'end', inputTokens: 5, outputTokens: 1, truncated: false }
          })(),
        }),
      },
      { request: ask() },
    )

    await run('refused by the model', { stream: failsWith('refusal') }, { request: ask() })
    await run('busy: the service', { stream: failsWith('rate-limited') }, { request: ask() })
    await run(
      'error: the model did not answer',
      { stream: failsWith('unavailable') },
      {
        request: ask(),
      },
    )
    await run(
      'error: the model broke off after a piece',
      {
        stream: () => ({
          kind: 'open',
          chunks: (async function* (): AsyncGenerator<StreamChunk> {
            yield { kind: 'token', text: 'Half' }
            yield { kind: 'failed', code: 'unavailable', message: 'gone' }
          })(),
        }),
      },
      { request: ask() },
    )
    {
      const held = saysThenHangs(['One'])
      const c = await world({ stream: held.script })
      const answer = record('cancelled by aiAssist.cancel', c, { request: ask() })
      while (held.signals.length === 0) await new Promise((resolve) => setTimeout(resolve, 5))
      await new Promise((resolve) => setTimeout(resolve, 20))
      runs.push(
        await record('busy: this person already has a run', c, {
          request: ask({ requestId: '3f2b8c1e-5d4a-4c6b-8e7f-0a1b2c3d4e60' }),
        }),
      )
      await c.w.provider.cancel({ requestId: ID, caller: ALICE })
      runs.push(await answer)
    }

    await run(
      'too-long: the text',
      { policy: { maxInputChars: 200 } },
      {
        request: ask({ turns: [{ role: 'person', text: 'a'.repeat(200) }] }),
      },
    )
    await run(
      'too-long: the turns',
      {},
      {
        request: ask({ turns: Array.from({ length: 41 }, () => ({ role: 'person', text: 'x' })) }),
      },
    )
    await run('consent-needed: nothing online was accepted', cloud, { request: ask() })
    await run('consent-needed: another destination was accepted', cloud, {
      request: ask({ acceptedReach: 'hub-cloud', acceptedDestinationId: 'another' }),
    })
    await run(
      'images-not-supported',
      {},
      {
        request: ask({ turns: [{ role: 'person', text: 'Look', images: ['photo-1'] }] }),
        images: { 'photo-1': new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) },
      },
    )
    await run('unavailable: no model for people', { profile: null }, { request: ask() })
    await run(
      'unavailable: not permitted, a device credential (403)',
      {},
      {
        request: ask(),
        headers: deviceHeaders('alice'),
      },
    )
    await run('unavailable: nobody is signed in (401)', {}, { request: ask(), headers: {} })
    await run(
      'error: the policy could not be read',
      { failPolicyRead: () => true },
      {
        request: ask(),
      },
    )
    await run(
      'error: a request that is not of the contract',
      {},
      {
        request: ask({ tools: ['x'] }),
      },
    )
    {
      const c = await world({ policy: { runsPerMinute: 1 } })
      await (await c.post({ request: ask() })).text()
      runs.push(await record('limit-reached: runs per minute (429)', c, { request: ask() }))
    }
    {
      const c = await world({})
      const { request: _omitted, ...rest } = await record('too-long: over the bytes (413)', c, {
        request: ask(),
        images: { a: new Uint8Array(11 * 1024 * 1024) },
      })
      runs.push({ ...rest, request: null })
    }

    const fixture = {
      about:
        'Written by packages/addon-ai/src/__tests__/chat-fixture.spec.ts from the real route. Do not edit.',
      availability: {
        local: await availability({}),
        cloud: cloudOffer,
        aModelThatSees: await availability({
          profile: { id: 'p', baseUrl: 'http://ollama.lan:11434/v1', supportsVision: true },
        }),
      },
      runs,
    }
    const words = new Set(runs.flatMap((r) => r.body.match(/"failure":"[a-z-]+"/g) ?? []))
    expect([...words].toSorted()).toEqual(
      [
        'busy',
        'cancelled',
        'consent-needed',
        'error',
        'images-not-supported',
        'limit-reached',
        'refused',
        'too-long',
        'unavailable',
      ].map((word) => `"failure":"${word}"`),
    )
    await expect(`${JSON.stringify(fixture, null, 2)}\n`).toMatchFileSnapshot(
      './fixtures/ai-chat-wire.json',
    )
  })
})
