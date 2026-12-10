/**
 * The viewer's log ingest refuses what it will not take, with a status the
 * viewer can act on (413 / 429 / 400), and reports every dropped batch.
 */
import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  CLIENT_LOG_LIMITS,
  createClientLogIngest,
  type ClientLogEntry,
  type ClientLogRefusal,
} from '../client-log-ingest'

interface Answer {
  readonly status: number
  readonly body: {
    ok?: boolean
    reason?: string
    ingested?: number
    rejected?: number
  }
  readonly headers: { [name: string]: string }
}

function harness(now: () => number = () => 0) {
  const batches: ClientLogEntry[][] = []
  const refusals: ClientLogRefusal[] = []
  const handler = createClientLogIngest((entries) => batches.push([...entries]), {
    onRefusal: (refusal) => refusals.push(refusal),
    now,
  })
  const send = (chunks: readonly string[], user = 'alice'): Answer => {
    const req = Object.assign(new EventEmitter(), {
      method: 'POST',
      headers: { 'x-dominevo-user': user },
    }) as unknown as IncomingMessage
    const headers: { [name: string]: string } = {}
    let raw = ''
    const res = {
      statusCode: 0,
      setHeader: (name: string, value: string) => {
        headers[name] = value
      },
      end: (text?: string) => {
        raw = text ?? ''
      },
    } as unknown as ServerResponse
    handler(req, res)
    for (const chunk of chunks) req.emit('data', Buffer.from(chunk))
    req.emit('end')
    return {
      status: res.statusCode,
      body: raw.length > 0 ? JSON.parse(raw) : {},
      headers,
    }
  }
  const post = (body: unknown, user?: string): Answer => send([JSON.stringify(body)], user)
  return { batches, refusals, send, post }
}

const entry = { ts: 1, level: 'warn', scope: 'live', msg: 'stalled' }

describe('client-log ingest limits', () => {
  it('ingests a valid batch and answers the count', () => {
    const h = harness()
    const answer = h.post({
      source: 'app',
      entries: [entry, { ...entry, msg: 'again' }],
    })
    expect(answer.status).toBe(200)
    expect(answer.body).toEqual({ ok: true, ingested: 2, rejected: 0 })
    expect(h.batches[0]?.map((e) => e.msg)).toEqual(['stalled', 'again'])
    expect(h.refusals).toEqual([])
  })

  it('refuses a body over the cap with 413 and reports it', () => {
    const h = harness()
    const half = 'x'.repeat(CLIENT_LOG_LIMITS.maxBodyBytes / 2 + 1)
    const answer = h.send([half, half])
    expect(answer.status).toBe(413)
    expect(answer.body).toEqual({ ok: false, reason: 'body-too-large' })
    expect(h.batches).toEqual([])
    expect(h.refusals).toMatchObject([{ reason: 'body-too-large', status: 413, user: 'alice' }])
  })

  it('refuses a batch with too many entries with 413', () => {
    const h = harness()
    const entries = Array.from({ length: CLIENT_LOG_LIMITS.maxEntries + 1 }, () => entry)
    const answer = h.post({ entries })
    expect(answer.status).toBe(413)
    expect(answer.body.reason).toBe('too-many-entries')
    expect(h.batches).toEqual([])
    expect(h.refusals).toMatchObject([
      {
        reason: 'too-many-entries',
        droppedEntries: CLIENT_LOG_LIMITS.maxEntries + 1,
      },
    ])
  })

  it('answers 400 with a reason for a body that is not JSON', () => {
    const h = harness()
    const answer = h.send(['{not json'])
    expect(answer.status).toBe(400)
    expect(answer.body).toEqual({ ok: false, reason: 'invalid-json' })
    expect(h.refusals).toMatchObject([{ reason: 'invalid-json', status: 400 }])
  })

  it('answers 400 for JSON that is not a batch, an empty batch, and one with no valid entry', () => {
    const h = harness()
    expect(h.post({ entries: 'nope' }).body.reason).toBe('invalid-batch')
    expect(h.post('hello').body.reason).toBe('invalid-batch')
    expect(h.post({ entries: [] }).body.reason).toBe('empty-batch')
    const none = h.post({ entries: [{ level: 'loud', msg: 'x' }, 7] })
    expect(none.status).toBe(400)
    expect(none.body.reason).toBe('no-valid-entries')
    expect(h.batches).toEqual([])
  })

  it('keeps the valid entries of a mixed batch and reports the rejected ones', () => {
    const h = harness()
    const answer = h.post({ entries: [entry, { level: 'loud' }] })
    expect(answer.status).toBe(200)
    expect(answer.body).toEqual({ ok: true, ingested: 1, rejected: 1 })
    expect(h.refusals).toMatchObject([{ reason: 'invalid-entries', droppedEntries: 1 }])
  })

  it('truncates a long message with a marker and replaces oversized data, keeping the camera id', () => {
    const h = harness()
    const long = 'm'.repeat(CLIENT_LOG_LIMITS.maxMessageChars + 25)
    h.post({
      entries: [
        { ...entry, msg: long, scope: 's'.repeat(500) },
        {
          ...entry,
          data: {
            deviceId: 7,
            blob: 'b'.repeat(CLIENT_LOG_LIMITS.maxDataBytes),
          },
        },
        { ...entry, data: { deviceId: 9, note: 'small' } },
      ],
    })
    const [first, second, third] = h.batches[0] ?? []
    expect(first?.msg).toBe(`${'m'.repeat(CLIENT_LOG_LIMITS.maxMessageChars)}…[truncated 25 chars]`)
    expect(first?.scope).toHaveLength(CLIENT_LOG_LIMITS.maxScopeChars)
    expect(second?.data).toMatchObject({ truncated: true, deviceId: 7 })
    expect(JSON.stringify(second?.data).length).toBeLessThan(200)
    expect(third?.data).toEqual({ deviceId: 9, note: 'small' })
  })

  it('answers 429 once a user spent the burst, per user, and refills with time', () => {
    let at = 0
    const h = harness(() => at)
    for (let i = 0; i < CLIENT_LOG_LIMITS.rateBurst; i++) {
      expect(h.post({ entries: [entry] }).status).toBe(200)
    }
    const refused = h.post({ entries: [entry] })
    expect(refused.status).toBe(429)
    expect(refused.body.reason).toBe('rate-limited')
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1)
    expect(h.batches).toHaveLength(CLIENT_LOG_LIMITS.rateBurst)
    // Another user has its own bucket.
    expect(h.post({ entries: [entry] }, 'bob').status).toBe(200)
    at += CLIENT_LOG_LIMITS.rateRefillMs
    expect(h.post({ entries: [entry] }).status).toBe(200)
  })

  it('reports a repeated refusal once per window, with the count it kept quiet', () => {
    let at = 0
    const h = harness(() => at)
    for (let i = 0; i < 5; i++) h.send(['{bad'])
    expect(h.refusals).toHaveLength(1)
    at += CLIENT_LOG_LIMITS.refusalLogWindowMs
    h.send(['{bad'])
    expect(h.refusals).toHaveLength(2)
    expect(h.refusals[1]).toMatchObject({
      reason: 'invalid-json',
      suppressed: 4,
    })
  })
})
