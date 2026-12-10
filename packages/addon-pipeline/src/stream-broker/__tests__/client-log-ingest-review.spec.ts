/**
 * Review follow-ups on the bounded client-log ingest: a free-form `source`,
 * an oversize body that is never read to the end, the 405 and 500 answers,
 * and a rate-limit map that evicts the least recently used key.
 */
import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  CLIENT_LOG_LIMITS,
  createClientLogIngest,
  type ClientLogRefusal,
} from '../client-log-ingest'
import { createTokenBucket } from '../client-log-rate-limit'

interface Exchange {
  readonly req: EventEmitter
  status(): number
  reason(): string | undefined
  destroyed(): boolean
  /** Bytes the handler was still listening for after it answered. */
  listening(): boolean
}

function open(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  init: { method?: string; headers?: { [name: string]: string } } = {},
): Exchange {
  let destroyed = false
  let raw = ''
  const emitter = new EventEmitter()
  const req = Object.assign(emitter, {
    method: init.method ?? 'POST',
    headers: init.headers ?? {},
    destroy: () => {
      destroyed = true
    },
  }) as unknown as IncomingMessage
  const res = {
    statusCode: 0,
    setHeader: () => undefined,
    end: (text?: string, done?: () => void) => {
      raw = text ?? ''
      done?.()
    },
  } as unknown as ServerResponse
  handler(req, res)
  return {
    req: emitter,
    status: () => res.statusCode,
    reason: () => (raw.length > 0 ? JSON.parse(raw).reason : undefined),
    destroyed: () => destroyed,
    listening: () => emitter.listenerCount('data') > 0,
  }
}

const entry = { ts: 1, level: 'warn', scope: 'live', msg: 'stalled' }

describe('client-log ingest review follow-ups', () => {
  it('keeps a source that is not a token, trimmed and cut at 64 characters', () => {
    const sources: string[] = []
    const handler = createClientLogIngest((_entries, source) => sources.push(source))
    for (const source of ['  my app  ', 'é'.repeat(100), 7]) {
      const x = open(handler)
      x.req.emit('data', Buffer.from(JSON.stringify({ source, entries: [entry] })))
      x.req.emit('end')
      expect(x.status()).toBe(200)
    }
    expect(sources).toEqual(['my app', 'é'.repeat(64), 'app'])
  })

  it('refuses on content-length alone, before reading any byte', () => {
    const refusals: ClientLogRefusal[] = []
    const handler = createClientLogIngest(() => undefined, { onRefusal: (r) => refusals.push(r) })
    const x = open(handler, {
      headers: { 'content-length': String(CLIENT_LOG_LIMITS.maxBodyBytes + 1) },
    })
    expect(x.status()).toBe(413)
    expect(x.reason()).toBe('body-too-large')
    expect(x.destroyed()).toBe(true)
    expect(x.listening()).toBe(false)
    expect(refusals).toMatchObject([{ reason: 'body-too-large', status: 413 }])
  })

  it('stops reading once the running count overflows, after the 413 went out', () => {
    const handler = createClientLogIngest(() => undefined)
    const x = open(handler)
    x.req.emit('data', Buffer.alloc(CLIENT_LOG_LIMITS.maxBodyBytes))
    expect(x.status()).toBe(0)
    expect(x.destroyed()).toBe(false)
    x.req.emit('data', Buffer.alloc(1))
    expect(x.status()).toBe(413)
    expect(x.destroyed()).toBe(true)
    expect(x.listening()).toBe(false)
  })

  it('answers 405 to anything but a POST and reports it', () => {
    const refusals: ClientLogRefusal[] = []
    const handler = createClientLogIngest(() => undefined, { onRefusal: (r) => refusals.push(r) })
    const x = open(handler, { method: 'GET' })
    expect(x.status()).toBe(405)
    expect(x.reason()).toBe('method-not-allowed')
    expect(refusals).toMatchObject([{ reason: 'method-not-allowed', status: 405 }])
  })

  it('answers 500 when forwarding the entries throws, and reports what was lost', () => {
    const refusals: ClientLogRefusal[] = []
    const handler = createClientLogIngest(
      () => {
        throw new Error('logger down')
      },
      { onRefusal: (r) => refusals.push(r) },
    )
    const x = open(handler)
    x.req.emit('data', Buffer.from(JSON.stringify({ entries: [entry, entry] })))
    x.req.emit('end')
    expect(x.status()).toBe(500)
    expect(x.reason()).toBe('ingest-failed')
    expect(refusals).toMatchObject([{ reason: 'ingest-failed', status: 500, droppedEntries: 2 }])
  })
})

describe('client-log token bucket', () => {
  it('evicts the least recently used key, never an active exhausted one', () => {
    const bucket = createTokenBucket({ capacity: 1, refillMs: 60_000, maxKeys: 2, now: () => 0 })
    expect(bucket.take('active').allowed).toBe(true)
    expect(bucket.take('idle').allowed).toBe(true)
    // `active` keeps hammering: it is now the most recently used key.
    expect(bucket.take('active').allowed).toBe(false)
    // A third key needs a slot: the idle one goes, not the exhausted one.
    expect(bucket.take('newcomer').allowed).toBe(true)
    expect(bucket.size()).toBe(2)
    expect(bucket.take('active').allowed).toBe(false)
  })
})
