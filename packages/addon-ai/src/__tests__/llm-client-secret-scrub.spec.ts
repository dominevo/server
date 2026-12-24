/**
 * No secret of a connection reaches the text of a failed call (planning#1530): the key and the
 * value of every extra header are replaced in the message of `generate` and of both failures of
 * `openStream`. An endpoint that echoes the request, or a library error that quotes it, is how a
 * value would otherwise reach a log, a chat bubble or an API answer.
 *
 * One test per place the message leaves the client: each fails when its scrub is removed.
 */
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { APICallError } from 'ai'
import { createLlmClient, type LlmCallRequest, mapLibraryError } from '../client/llm-client.js'
import { makeProfile } from './support/profile.js'

const HEADER_VALUE = 'GATEWAYHEADERVALUE-7f3a'
const API_KEY = 'sk-APIKEYVALUE-91c2'

const eager = vi.hoisted(() => ({ failure: null as Error | null }))

vi.mock('ai', async () => {
  const real = await vi.importActual<typeof import('ai')>('ai')
  const streamText: typeof real.streamText = (options) => {
    // The fault the library raises before it dials: thrown from the call itself.
    if (eager.failure !== null) throw eager.failure
    return real.streamText(options)
  }
  return { ...real, streamText }
})

/** An endpoint that refuses and quotes what it was sent, as a gateway's debug answer does. */
const echoingFetch: typeof fetch = async () =>
  new Response(
    JSON.stringify({
      error: `rejected: x-gateway=${HEADER_VALUE} authorization=Bearer ${API_KEY}`,
    }),
    { status: 401, headers: { 'content-type': 'application/json' } },
  )

function request(): LlmCallRequest {
  return {
    profile: makeProfile({
      apiKey: API_KEY,
      extraHeaders: [{ name: 'X-Gateway', value: HEADER_VALUE }],
      retry: { enabled: false, maxAttempts: 1 },
    }),
    prompt: 'q',
    signal: new AbortController().signal,
  }
}

const STREAM_BOUNDS = { connectTimeoutMs: 1_000, firstTokenTimeoutMs: 5_000 } as const

/** A socket that connects at once: the handshake is not what is under test. */
class ConnectedSocket extends EventEmitter {
  constructor() {
    super()
    queueMicrotask(() => this.emit('connect'))
  }
  destroy(): void {}
}

function client(): ReturnType<typeof createLlmClient> {
  return createLlmClient({ fetchImpl: echoingFetch, connectImpl: () => new ConnectedSocket() })
}

function expectScrubbed(message: string): void {
  expect(message).not.toContain(HEADER_VALUE)
  expect(message).not.toContain(API_KEY)
  expect(message).toContain('***')
}

describe('a failed call never quotes a secret of its connection', () => {
  it('a value that straddles the length cut leaves no prefix behind', () => {
    const responseBody = `${'x'.repeat(490)}${HEADER_VALUE}`
    const failure = new APICallError({
      message: 'refused',
      url: 'http://127.0.0.1/v1',
      requestBodyValues: {},
      statusCode: 401,
      responseBody,
    })
    expect(mapLibraryError(failure, [HEADER_VALUE]).message).toBe(`${'x'.repeat(490)}***`)
  })

  it('generate: the refusal an endpoint echoes comes back without the values', async () => {
    const result = await client().generate(request(), 5_000)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('auth')
    expect(result.message).toContain('rejected: x-gateway=')
    expectScrubbed(result.message)
  })

  it('openStream: a refusal the provider states comes back without the values', async () => {
    const outcome = await client().openStream(request(), STREAM_BOUNDS)
    expect(outcome.kind).toBe('provider-error')
    if (outcome.kind !== 'provider-error') return
    expect(outcome.code).toBe('auth')
    expect(outcome.message).toContain('rejected: x-gateway=')
    expectScrubbed(outcome.message)
  })

  it('openStream: a fault raised before anything is dialed comes back without the values', async () => {
    eager.failure = new Error(`cannot build the request: headers {"X-Gateway":"${HEADER_VALUE}"}`)
    try {
      const outcome = await client().openStream(request(), STREAM_BOUNDS)
      expect(outcome.kind).toBe('provider-error')
      if (outcome.kind !== 'provider-error') return
      expect(outcome.message).toContain('cannot build the request')
      expect(outcome.message).not.toContain(HEADER_VALUE)
      expect(outcome.message).toContain('***')
    } finally {
      eager.failure = null
    }
  })
})
