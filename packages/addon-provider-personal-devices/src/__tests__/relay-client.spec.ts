import { describe, expect, it, vi } from 'vitest'
import { RelayClient, type RelayFetch } from '../push/relay-client.js'

const BASE = 'https://relay.example.com'
const CREDENTIAL = `rdc_${'a'.repeat(43)}`
const PAYLOAD = { aps: { 'mutable-content': 1 }, e: 'blob', n: 'n-1' }

function reply(status: number, body: unknown = {}): ReturnType<RelayFetch> {
  return Promise.resolve({ status, text: async () => JSON.stringify(body) })
}

function clientAnswering(status: number, body?: unknown) {
  const doFetch = vi.fn<RelayFetch>(() => reply(status, body))
  return { doFetch, client: new RelayClient(doFetch) }
}

async function sendOnce(client: RelayClient) {
  return client.send({ baseUrl: BASE, credential: CREDENTIAL, payload: PAYLOAD, priority: 10 })
}

describe('RelayClient.send', () => {
  it('posts the payload with the credential as a bearer token', async () => {
    const { doFetch, client } = clientAnswering(200, { status: 'sent' })
    expect(await sendOnce(client)).toEqual({ kind: 'sent' })
    const [url, init] = doFetch.mock.calls[0] ?? []
    expect(url).toBe(`${BASE}/api/v1/relay/push`)
    expect(init?.method).toBe('POST')
    expect(init?.headers.authorization).toBe(`Bearer ${CREDENTIAL}`)
    expect(JSON.parse(init?.body ?? '{}')).toEqual({ payload: PAYLOAD, priority: 10 })
  })

  it('never puts the credential in the URL or the body', async () => {
    const { doFetch, client } = clientAnswering(200)
    await sendOnce(client)
    const [url, init] = doFetch.mock.calls[0] ?? []
    expect(url).not.toContain(CREDENTIAL)
    expect(init?.body).not.toContain(CREDENTIAL)
  })

  it.each([
    [404, {}, { kind: 'relay-disabled' }],
    [401, {}, { kind: 'credential-lost', reason: 'unknown-credential' }],
    [403, { status: 'revoked' }, { kind: 'credential-lost', reason: 'revoked' }],
    [403, { status: 'hub-blocked' }, { kind: 'refused', reason: 'hub-blocked' }],
    [403, { status: 'app-not-allowed' }, { kind: 'refused', reason: 'app-not-allowed' }],
    [410, { status: 'gone' }, { kind: 'gone' }],
    [
      429,
      { status: 'rate-limited', scope: 'burst', retryAfter: 30 },
      { kind: 'rate-limited', retryAfter: 30 },
    ],
    [
      400,
      { status: 'invalid-payload', problems: ['e must be a non-empty string'] },
      { kind: 'invalid-payload', problems: ['e must be a non-empty string'] },
    ],
    [
      502,
      { status: 'failed', reason: 'APNs send failed' },
      { kind: 'failed', status: 502, reason: 'failed' },
    ],
  ])('maps HTTP %i %j to %j', async (status, body, expected) => {
    const { client } = clientAnswering(status, body)
    expect(await sendOnce(client)).toEqual(expected)
  })

  it('reads the status of a Nest-wrapped error body', async () => {
    const { client } = clientAnswering(403, { message: { status: 'revoked' } })
    expect(await sendOnce(client)).toEqual({ kind: 'credential-lost', reason: 'revoked' })
  })

  it('reports a network error as a failed send, never a throw', async () => {
    const client = new RelayClient(() => Promise.reject(new Error('ECONNREFUSED')))
    expect(await sendOnce(client)).toEqual({ kind: 'failed', status: null, reason: 'ECONNREFUSED' })
  })
})

describe('RelayClient.revoke', () => {
  const input = { baseUrl: `${BASE}/`, relayDeviceId: 'dev 1', credential: CREDENTIAL }

  it('deletes the device with the credential', async () => {
    const { doFetch, client } = clientAnswering(200, { status: 'revoked' })
    expect(await client.revoke(input)).toBe('revoked')
    const [url, init] = doFetch.mock.calls[0] ?? []
    expect(url).toBe(`${BASE}/api/v1/relay/devices/dev%201`)
    expect(init?.method).toBe('DELETE')
    expect(init?.headers.authorization).toBe(`Bearer ${CREDENTIAL}`)
  })

  it.each([
    [404, 'not-found'],
    [410, 'gone'],
    [401, 'unauthorized'],
    [403, 'unauthorized'],
  ])('answers HTTP %i as %s', async (status, expected) => {
    const { client } = clientAnswering(status)
    expect(await client.revoke(input)).toBe(expected)
  })

  it('throws on a server error, so the caller retries', async () => {
    const { client } = clientAnswering(503)
    await expect(client.revoke(input)).rejects.toThrow('HTTP 503')
  })

  it('throws on a network error', async () => {
    const client = new RelayClient(() => Promise.reject(new Error('ETIMEDOUT')))
    await expect(client.revoke(input)).rejects.toThrow('ETIMEDOUT')
  })
})
