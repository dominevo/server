import { describe, expect, it, vi } from 'vitest'
import { RelayClient, type RelayFetch } from '../push/relay-client.js'

const BASE = 'https://relay.example.com'
const CREDENTIAL = `rdc_${'a'.repeat(43)}`
const PAYLOAD = { aps: { 'mutable-content': 1 }, e: 'blob', n: 'n-1', f: 'fp-1' }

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
    [
      401,
      { message: 'invalid credential' },
      { kind: 'credential-lost', reason: 'unknown-credential' },
    ],
    [403, { status: 'revoked' }, { kind: 'credential-lost', reason: 'revoked' }],
    [403, { status: 'hub-blocked' }, { kind: 'refused', reason: 'hub-blocked' }],
    [403, { status: 'app-not-allowed' }, { kind: 'refused', reason: 'app-not-allowed' }],
    [410, { status: 'gone' }, { kind: 'gone' }],
    [410, { status: 'gone', tokenKind: 'voip' }, { kind: 'gone', tokenKind: 'voip' }],
    [410, { status: 'gone', tokenKind: 'alert' }, { kind: 'gone', tokenKind: 'alert' }],
    [410, { message: { status: 'gone', tokenKind: 'voip' } }, { kind: 'gone', tokenKind: 'voip' }],
    // A kind this hub does not know is no kind: today's behaviour.
    [410, { status: 'gone', tokenKind: 'sms' }, { kind: 'gone' }],
    [422, { status: 'no-voip-token' }, { kind: 'no-voip-token' }],
    [422, { message: { status: 'no-voip-token' } }, { kind: 'no-voip-token' }],
    [422, {}, { kind: 'failed', status: 422, reason: 'HTTP 422' }],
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

  it.each([
    [401, {}],
    [401, { message: 'Unauthorized' }],
    [403, {}],
    [403, { message: 'Forbidden' }],
    [410, {}],
  ])('treats a bare HTTP %i (a proxy, not the relay) as a transient failure, never a lost credential', async (status, body) => {
    const { client } = clientAnswering(status, body)
    const outcome = await sendOnce(client)
    expect(outcome.kind).toBe('failed')
  })

  it('sends with redirect: error, so a redirect cannot carry the credential elsewhere', async () => {
    const { doFetch, client } = clientAnswering(200)
    await sendOnce(client)
    expect(doFetch.mock.calls[0]?.[1].redirect).toBe('error')
  })

  it('reads the status of a Nest-wrapped error body', async () => {
    const { client } = clientAnswering(403, { message: { status: 'revoked' } })
    expect(await sendOnce(client)).toEqual({ kind: 'credential-lost', reason: 'revoked' })
  })

  it('reports a network error as a failed send, never a throw', async () => {
    const client = new RelayClient(() => Promise.reject(new Error('boom')))
    expect(await sendOnce(client)).toEqual({ kind: 'failed', status: null, reason: 'boom' })
  })

  describe('a failed fetch keeps its cause and says whether the request ever left', () => {
    function fetchFailed(cause: unknown): Error {
      return new TypeError('fetch failed', { cause })
    }
    function coded(code: string, message: string): Error {
      return Object.assign(new Error(message), { code })
    }

    it.each([
      'ENOTFOUND',
      'EAI_AGAIN',
      'ECONNREFUSED',
      'ENETUNREACH',
      'EHOSTUNREACH',
      'UND_ERR_CONNECT_TIMEOUT',
    ])('%s means the request never left', async (code) => {
      const client = new RelayClient(() =>
        Promise.reject(fetchFailed(coded(code, `${code} detail`))),
      )
      const outcome = await sendOnce(client)
      expect(outcome).toEqual({
        kind: 'failed',
        status: null,
        reason: `fetch failed: ${code} ${code} detail`,
        neverLeft: true,
      })
    })

    it('a reset after the connection was up is unknown, never "never left"', async () => {
      const client = new RelayClient(() =>
        Promise.reject(fetchFailed(coded('ECONNRESET', 'read ECONNRESET'))),
      )
      const outcome = await sendOnce(client)
      expect(outcome).toMatchObject({ kind: 'failed', status: null })
      expect(outcome).not.toHaveProperty('neverLeft')
    })

    it('a request timeout is unknown', async () => {
      const timeout = Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
      })
      const outcome = await sendOnce(new RelayClient(() => Promise.reject(timeout)))
      expect(outcome).not.toHaveProperty('neverLeft')
    })

    it('an aggregate of attempts is never-left only when every attempt is', async () => {
      const allRefused = fetchFailed(
        Object.assign(
          new AggregateError([coded('ECONNREFUSED', 'a'), coded('ENETUNREACH', 'b')], ''),
          {
            code: 'ECONNREFUSED',
          },
        ),
      )
      expect(await sendOnce(new RelayClient(() => Promise.reject(allRefused)))).toMatchObject({
        neverLeft: true,
      })
      const mixed = fetchFailed(
        new AggregateError([coded('ECONNREFUSED', 'a'), coded('ECONNRESET', 'b')], ''),
      )
      expect(await sendOnce(new RelayClient(() => Promise.reject(mixed)))).not.toHaveProperty(
        'neverLeft',
      )
    })

    it('scrubs the hostname, a non-default port and IP literals of both families', async () => {
      const onPort = (cause: Error) =>
        new RelayClient(() => Promise.reject(fetchFailed(cause))).send({
          baseUrl: 'https://relay.example.com:8443',
          credential: CREDENTIAL,
          payload: PAYLOAD,
          priority: 10,
        })
      const named = await onPort(coded('ENOTFOUND', 'getaddrinfo ENOTFOUND relay.example.com'))
      expect(JSON.stringify(named)).not.toContain('relay.example.com')
      const v4 = await onPort(coded('ECONNREFUSED', 'connect ECONNREFUSED 203.0.113.7:8443'))
      expect(v4).toMatchObject({ reason: 'fetch failed: ECONNREFUSED connect ECONNREFUSED <ip>' })
      const v6 = await onPort(coded('ENETUNREACH', 'connect ENETUNREACH 2001:db8::7:8443 - Local'))
      const text = JSON.stringify(v6)
      for (const leaked of ['2001', 'db8', '8443']) expect(text).not.toContain(leaked)
      expect(text).toContain('ENETUNREACH')
      const bracketed = await onPort(coded('ECONNREFUSED', 'connect ECONNREFUSED [::1]:8443'))
      expect(JSON.stringify(bracketed)).not.toContain('::1')
      expect(JSON.stringify(bracketed)).not.toContain('8443')
    })

    it('never prints the relay host, the credential or the payload', async () => {
      const cause = coded('ENOTFOUND', 'getaddrinfo ENOTFOUND relay.example.com')
      const outcome = await sendOnce(new RelayClient(() => Promise.reject(fetchFailed(cause))))
      const text = JSON.stringify(outcome)
      expect(text).not.toContain('relay.example.com')
      expect(text).not.toContain(CREDENTIAL)
      expect(text).not.toContain('blob')
    })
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

  it('revokes with redirect: error', async () => {
    const { doFetch, client } = clientAnswering(200)
    await client.revoke(input)
    expect(doFetch.mock.calls[0]?.[1].redirect).toBe('error')
  })

  it.each([
    [404, {}, 'not-found'],
    [410, {}, 'gone'],
    [401, { message: 'invalid credential' }, 'unauthorized'],
    [400, { message: 'bad id' }, 'rejected'],
    [405, {}, 'rejected'],
  ])('answers HTTP %i as the final outcome %s', async (status, body, expected) => {
    const { client } = clientAnswering(status, body)
    expect(await client.revoke(input)).toBe(expected)
  })

  it.each([
    [503, {}],
    [429, {}],
    [401, {}],
    [403, {}],
  ])('throws on HTTP %i, an answer a retry may beat', async (status, body) => {
    const { client } = clientAnswering(status, body)
    await expect(client.revoke(input)).rejects.toThrow(`HTTP ${status}`)
  })

  it('throws on a network error', async () => {
    const client = new RelayClient(() => Promise.reject(new Error('ETIMEDOUT')))
    await expect(client.revoke(input)).rejects.toThrow('ETIMEDOUT')
  })
})

describe('RelayClient.sendCall (D1160)', () => {
  const CALL = { e: 'blob', n: 'call-1', f: 'fp-1' }

  it('posts a call push: no aps, top priority, the voip type and the expiry', async () => {
    const { doFetch, client } = clientAnswering(200, { status: 'sent' })
    expect(
      await client.sendCall({
        baseUrl: BASE,
        credential: CREDENTIAL,
        payload: CALL,
        expiration: 1_800_000_035,
      }),
    ).toEqual({ kind: 'sent' })
    const [url, init] = doFetch.mock.calls[0] ?? []
    expect(url).toBe(`${BASE}/api/v1/relay/push`)
    expect(init?.headers.authorization).toBe(`Bearer ${CREDENTIAL}`)
    expect(JSON.parse(init?.body ?? '{}')).toEqual({
      payload: CALL,
      priority: 10,
      pushType: 'voip',
      expiration: 1_800_000_035,
    })
  })

  it('answers a relay that does not take call pushes with its problems', async () => {
    const { client } = clientAnswering(400, {
      status: 'invalid-payload',
      problems: ['aps is required'],
    })
    expect(
      await client.sendCall({
        baseUrl: BASE,
        credential: CREDENTIAL,
        payload: CALL,
        expiration: 1,
      }),
    ).toEqual({ kind: 'invalid-payload', problems: ['aps is required'] })
  })
})

describe('RelayClient.sendWake (planning#1305)', () => {
  const WAKE = { e: 'blob', n: 'sess-1', f: 'fp-1' }

  it('wakes the phone as a voip call push: no aps, no tokenKind, priority 10, the expiry', async () => {
    const { doFetch, client } = clientAnswering(200, { status: 'sent' })
    expect(
      await client.sendWake({
        baseUrl: BASE,
        credential: CREDENTIAL,
        payload: WAKE,
        target: 'voip',
        expiration: 1_800_000_015,
      }),
    ).toEqual({ kind: 'sent' })
    const [url, init] = doFetch.mock.calls[0] ?? []
    expect(url).toBe(`${BASE}/api/v1/relay/push`)
    expect(JSON.parse(init?.body ?? '{}')).toEqual({
      payload: WAKE,
      priority: 10,
      pushType: 'voip',
      expiration: 1_800_000_015,
    })
  })

  it('wakes the Watch as a voip push to the watch-voip token', async () => {
    const { doFetch, client } = clientAnswering(200, { status: 'sent' })
    await client.sendWake({
      baseUrl: BASE,
      credential: CREDENTIAL,
      payload: WAKE,
      target: 'watch-voip',
      expiration: 1_800_000_015,
    })
    expect(JSON.parse(doFetch.mock.calls[0]?.[1]?.body ?? '{}')).toEqual({
      payload: WAKE,
      priority: 10,
      pushType: 'voip',
      tokenKind: 'watch-voip',
      expiration: 1_800_000_015,
    })
  })

  it.each(['voip', 'watch-voip'] as const)('reads the %s kind of a 410', async (tokenKind) => {
    const { client } = clientAnswering(410, { status: 'gone', tokenKind })
    expect(
      await client.sendWake({
        baseUrl: BASE,
        credential: CREDENTIAL,
        payload: WAKE,
        target: tokenKind,
        expiration: 1,
      }),
    ).toEqual({ kind: 'gone', tokenKind })
  })

  it.each([
    ['no-voip-token', { kind: 'no-voip-token' }],
    ['no-watch-token', { kind: 'no-watch-token' }],
    ['invalid-token-kind', { kind: 'invalid-token-kind' }],
  ] as const)('maps the relay 422 %s to its own outcome', async (status, expected) => {
    const { client } = clientAnswering(422, { status })
    expect(
      await client.sendWake({
        baseUrl: BASE,
        credential: CREDENTIAL,
        payload: WAKE,
        target: 'voip',
        expiration: 1,
      }),
    ).toEqual(expected)
  })
})
