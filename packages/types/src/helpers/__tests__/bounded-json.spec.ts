import { describe, expect, it } from 'vitest'
import {
  type BoundedJsonResult,
  fetchBoundedJson,
  maxAgeMsOf,
  retryAfterMsOf,
} from '../bounded-json.js'
import { weatherFailureOfHttp } from '../weather-source-http.js'

const SECRET_URL = 'https://weather.example.test/hunter2/48.86,2.29'

function run(fetchFn: typeof fetch, timeoutMs = 1_000): Promise<BoundedJsonResult> {
  return fetchBoundedJson({
    fetchFn,
    url: SECRET_URL,
    headers: {},
    timeoutMs,
    maxBytes: 100,
    now: () => 0,
  })
}

describe('fetchBoundedJson', () => {
  it('stops reading a body that is too large', async () => {
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        sent += 1
        controller.enqueue(new Uint8Array(60))
      },
    })
    expect(await run(() => Promise.resolve(new Response(endless)))).toEqual({
      ok: false,
      reason: 'too-large',
    })
    expect(sent).toBeLessThan(5)
  })

  it('gives up after the timeout, also when the body stalls', async () => {
    const stalled: typeof fetch = (_url, init) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start: (controller) =>
              init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted'))),
          }),
        ),
      )
    expect(await run(stalled, 20)).toEqual({ ok: false, reason: 'timeout' })
  })

  it('follows no redirect, and an error never carries the URL', async () => {
    let redirect: RequestInit['redirect']
    const answer = await run((url, init) => {
      redirect = init?.redirect
      return Promise.reject(new Error(`cannot fetch ${String(url)}`))
    })
    expect(redirect).toBe('error')
    expect(answer).toEqual({ ok: false, reason: 'unreachable' })
  })

  it('a page that is not JSON is its own reason', async () => {
    expect(await run(() => Promise.resolve(new Response('<html>')))).toEqual({
      ok: false,
      reason: 'not-json',
    })
  })
})

it('reads how long to wait, in seconds or as a date', () => {
  expect(retryAfterMsOf('30', 0)).toBe(30_000)
  expect(retryAfterMsOf('Thu, 01 Jan 1970 00:01:00 GMT', 10_000)).toBe(50_000)
  expect([null, '', '-1', 'soon'].map((h) => retryAfterMsOf(h, 0))).toEqual(
    Array.from({ length: 4 }, () => undefined),
  )
  expect(maxAgeMsOf('public, max-age=900')).toBe(900_000)
  expect(maxAgeMsOf('no-store')).toBeUndefined()
})

it('tells a refused key from a spent allowance and from a broken service', () => {
  const reasonOf = (status: number) =>
    weatherFailureOfHttp({ ok: false, reason: 'status', status }).reason
  expect([401, 403, 429, 503, 404].map(reasonOf)).toEqual([
    'key-refused',
    'key-refused',
    'rate-limited',
    'unreachable',
    'bad-answer',
  ])
})
