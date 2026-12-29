/** What a service's answer says of a person's key, and that its words and the key go no further. */
import { describe, expect, it, vi } from 'vitest'
import { type ServiceVerdict, serviceFetch, verdictOf } from '../own/service-answer.js'

const NOW = Date.UTC(2026, 0, 10, 12)
const KEY = 'planted-key-0123456789'

describe('verdictOf', () => {
  it.each<[string, number, string, ServiceVerdict]>([
    ['a 401, whatever it says', 401, '', { kind: 'key' }],
    ['a 402', 402, '', { kind: 'quota', until: null }],
    ['a 403 about the key', 403, '{"error":"x-api-key"}', { kind: 'key' }],
    ['a 403 about something else', 403, 'not in your country', { kind: 'other' }],
    ['a 400 that calls the key wrong', 400, 'API key not valid.', { kind: 'key' }],
    ['a 400 about the request', 400, 'max_tokens is too large', { kind: 'other' }],
    ['a 429 with no credit', 429, 'insufficient_quota', { kind: 'quota', until: null }],
    ['a 429 of the day', 429, 'limit of requests per day', { kind: 'quota', until: null }],
    ['a 429 of the minute', 429, 'quota: requests per minute', { kind: 'other' }],
    ['a 429 with no reason', 429, 'slow down', { kind: 'other' }],
    ['a 500 that names the key', 500, 'invalid api key', { kind: 'other' }],
  ])('%s', (_what, status, body, verdict) => {
    expect(verdictOf(status, body, {}, NOW)).toEqual(verdict)
  })

  it('takes the moment it is back from the words, then from the header', () => {
    const body = 'spend limit. You will regain access on 2026-02-01 at 00:00 UTC.'
    expect(verdictOf(400, body, {}, NOW)).toEqual({ kind: 'quota', until: Date.UTC(2026, 1, 1) })
    expect(verdictOf(429, 'insufficient_quota', { 'Retry-After': '60' }, NOW)).toEqual({
      kind: 'quota',
      until: NOW + 60_000,
    })
  })
})

describe('serviceFetch', () => {
  function world(answer: () => Response) {
    const refused: ServiceVerdict[] = []
    const fetchImpl = vi.fn<typeof fetch>(async () => answer())
    const send = serviceFetch({
      baseUrl: 'https://api.service.example/v1',
      now: () => NOW,
      refused: (verdict) => refused.push(verdict),
      fetchImpl,
    })
    return { send, fetchImpl, refused }
  }

  it.each([
    'https://elsewhere.example/v1/models',
    'http://api.service.example/v1/models',
    'https://api.service.example:8443/v1/models',
    'https://api.service.example/v1/../admin',
    'https://api.service.example/v10/models',
    'https://api.service.example.elsewhere.example/v1/models',
  ])('sends nothing to %s', async (address) => {
    const { send, fetchImpl } = world(() => new Response('{}'))
    await expect(send(address)).rejects.toThrow('not for the service')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('follows no redirect, also when it is asked to', async () => {
    const { send, fetchImpl } = world(() => new Response('{}'))
    await send('https://api.service.example/v1/models', { redirect: 'follow' })
    expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe('error')
  })

  it('replaces the text and the headers of a refusal', async () => {
    const { send, refused } = world(
      () =>
        new Response(`Incorrect API key provided: ${KEY}`, {
          status: 401,
          headers: { 'x-debug': KEY },
        }),
    )
    const answer = await send('https://api.service.example/v1/models')
    expect(answer.status).toBe(401)
    expect(await answer.text()).not.toContain(KEY)
    expect(JSON.stringify([...answer.headers])).not.toContain(KEY)
    expect(refused).toEqual([{ kind: 'key' }])
  })
})
