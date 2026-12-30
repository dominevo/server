/**
 * The talk plane over real HTTP (planning#1282 P3e-1): the wire the watch speaks.
 *
 * Disarm checks (each was run, the named rows went RED):
 *   - `statusOf` answers 400 for busy → the busy row (409 + Retry-After + header);
 *   - both `sessions.find` checks of the audio handler removed → the session-gone and
 *     other-principal rows, and audio after DELETE (either one alone is not enough: the second
 *     covers a session that ended while the body was read);
 *   - `owner` read from the user id header → "another login of the same person";
 *   - the body limit removed → the oversize row.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { isHubOwnedRequestHeader, WATCH_TALK_SESSION_HEADER } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createTalkHandler } from '../talk-handler.js'
import { TalkLeases } from '../talk-lease.js'
import { createTalkSessions, type TalkSessions } from '../talk-sessions.js'
import { type FakeIntercom, fakeIntercom, quietLogger } from './talk-fixtures.js'

let server: Server
let base = ''
let intercom: FakeIntercom
let leases: TalkLeases
let sessions: TalkSessions
let logger: ReturnType<typeof quietLogger>

/** What the hub writes for one login. */
const as = (login: string): Record<string, string> => ({
  'x-dominevo-user-id': 'ann',
  'x-dominevo-user-credential': login,
})

beforeEach(async () => {
  intercom = fakeIntercom()
  leases = new TalkLeases()
  sessions = createTalkSessions({ logger: quietLogger(), intercom, leases })
  logger = quietLogger()
  const handler = createTalkHandler({ logger, sessions })
  server = createServer((req, res) => {
    void handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})

afterEach(async () => {
  await sessions.dispose()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const open = (user = 'u1', query = '', device = 7) =>
  fetch(`${base}/${String(device)}/session${query}`, {
    method: 'POST',
    headers: as(user),
  })
const audio = (
  sid: string,
  seq: number,
  body: Buffer = Buffer.alloc(800, 1),
  user = 'u1',
  headers: Record<string, string> = {},
) =>
  fetch(`${base}/7/audio?sid=${sid}&seq=${String(seq)}`, {
    method: 'POST',
    headers: {
      ...as(user),
      'content-type': 'application/octet-stream',
      ...headers,
    },
    body: new Uint8Array(body),
  })

describe('talk plane: session', () => {
  it('answers 201 with the session the watch must speak', async () => {
    const res = await open()
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({
      sid: expect.any(String),
      codec: 'g711ulaw',
      sampleRate: 8000,
      channels: 1,
      maxMs: 600_000,
      idleMs: 5_000,
      chunkMaxBytes: 4_000,
    })
  })

  it('re-POSTing the same sid answers the same session', async () => {
    const first = (await (await open()).json()) as { sid: string }
    const again = await open('u1', `?sid=${first.sid}`)
    expect(again.status).toBe(201)
    expect(((await again.json()) as { sid: string }).sid).toBe(first.sid)
  })

  it('refuses a second talker 409 busy with Retry-After and the refusal header', async () => {
    await open('u1')
    const res = await open('u2')
    expect(res.status).toBe(409)
    expect(res.headers.get('x-live-refusal')).toBe('busy')
    expect(res.headers.get('cache-control')).toBe('no-store')
    const retry = Number(res.headers.get('retry-after'))
    expect(retry).toBeGreaterThan(55)
    expect(retry).toBeLessThanOrEqual(600)
    expect(await res.json()).toEqual({ reason: 'busy', retryAfterS: retry })
  })

  it('another login of the same person is another talker, and cannot reach the session', async () => {
    const { sid } = (await (await open('phone')).json()) as { sid: string }
    expect((await open('tablet')).status).toBe(409)
    expect((await open('tablet', `?sid=${sid}`)).status).toBe(410)
    expect((await audio(sid, 0, undefined, 'tablet')).status).toBe(410)
    const lost = await open('phone')
    expect(((await lost.json()) as { sid: string }).sid).toBe(sid)
    expect(intercom.starts).toEqual([7])
  })

  it('answers 410 session-gone when the session to go on with is over, and opens none', async () => {
    const { sid } = (await (await open()).json()) as { sid: string }
    await fetch(`${base}/7/session?sid=${sid}`, { method: 'DELETE', headers: as('u1') })
    for (const query of [`?sid=${sid}`, '?sid=made-up', '?sid=']) {
      const res = await open('u1', query)
      expect(res.status, query).toBe(410)
      expect(await res.json()).toEqual({ reason: 'session-gone' })
    }
    expect(intercom.starts).toEqual([7])
  })

  it('refuses a camera without an intercom 404 talk-unsupported', async () => {
    intercom.bound = false
    const res = await open()
    expect(res.status).toBe(404)
    expect(res.headers.get('x-live-refusal')).toBe('talk-unsupported')
    expect(await res.json()).toEqual({ reason: 'talk-unsupported' })
  })

  it('answers 503 source-unavailable with a retry when the status cannot be read', async () => {
    intercom.status = 'throw'
    const res = await open()
    expect(res.status).toBe(503)
    expect(res.headers.get('x-live-refusal')).toBe('source-unavailable')
    expect(res.headers.get('retry-after')).toBe('5')
  })

  it('refuses a request that did not come through the hub', async () => {
    for (const headers of [undefined, { 'x-dominevo-user-id': 'ann' }]) {
      const res = await fetch(`${base}/7/session`, { method: 'POST', headers })
      expect(res.status).toBe(401)
    }
  })
})

describe('talk plane: audio', () => {
  it('takes a chunk with 204 and pushes it to the camera', async () => {
    const { sid } = (await (await open()).json()) as { sid: string }
    const res = await audio(sid, 0)
    expect(res.status).toBe(204)
    await new Promise((r) => setTimeout(r, 250))
    expect(intercom.frames).toHaveLength(1)
  })

  it('answers 204 for a stale seq without pushing it', async () => {
    const { sid } = (await (await open()).json()) as { sid: string }
    await audio(sid, 0)
    await audio(sid, 1)
    const stale = await audio(sid, 1)
    expect(stale.status).toBe(204)
    await new Promise((r) => setTimeout(r, 250))
    expect(intercom.frames.map((f) => f.sequenceNumber)).toEqual([0, 1])
  })

  it('answers 400 bad-request for a body over the limit, an empty body or a bad query', async () => {
    const { sid } = (await (await open()).json()) as { sid: string }
    const big = await audio(sid, 0, Buffer.alloc(4_001, 1))
    expect(big.status).toBe(400)
    expect(big.headers.get('x-live-refusal')).toBe('bad-request')
    expect((await audio(sid, 1, Buffer.alloc(0))).status).toBe(400)
    expect((await audio(sid, -1)).status).toBe(400)
    expect((await audio(sid, 1, undefined, 'u1', { 'content-type': 'text/plain' })).status).toBe(
      400,
    )
  })

  it('answers 410 session-gone for an unknown sid and for another principal', async () => {
    const { sid } = (await (await open('u1')).json()) as { sid: string }
    const unknown = await audio('nope', 0)
    expect(unknown.status).toBe(410)
    expect(unknown.headers.get('x-live-refusal')).toBe('session-gone')
    expect((await audio(sid, 0, undefined, 'u2')).status).toBe(410)
  })
})

describe('talk plane: close', () => {
  it('DELETE ends the camera session, is idempotent, and audio after it is 410', async () => {
    const { sid } = (await (await open()).json()) as { sid: string }
    const del = () =>
      fetch(`${base}/7/session?sid=${sid}`, {
        method: 'DELETE',
        headers: as('u1'),
      })
    expect((await del()).status).toBe(204)
    expect((await del()).status).toBe(204)
    expect(intercom.ends).toEqual([7])
    expect((await audio(sid, 5)).status).toBe(410)
    expect(
      (
        await fetch(`${base}/7/session?sid=zzz`, {
          method: 'DELETE',
          headers: as('u1'),
        })
      ).status,
    ).toBe(204)
  })
})

describe('talk plane: the session id in a header', () => {
  const named = (sid: string, login = 'u1') => ({
    ...as(login),
    [WATCH_TALK_SESSION_HEADER]: sid,
  })
  const session = (method: 'POST' | 'DELETE', headers: Record<string, string>, query = '') =>
    fetch(`${base}/7/session${query}`, { method, headers })
  const chunk = (headers: Record<string, string>, query: string) =>
    fetch(`${base}/7/audio?${query}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(Buffer.alloc(800, 1)),
    })
  const openSid = async (): Promise<string> =>
    ((await (await open()).json()) as { sid: string }).sid
  const everythingLogged = (): string =>
    JSON.stringify(
      [logger.debug, logger.info, logger.warn, logger.error].map(
        (level) => vi.mocked(level).mock.calls,
      ),
    )

  it('is a header a client may write: the hub does not take it for its own', () => {
    expect(isHubOwnedRequestHeader(WATCH_TALK_SESSION_HEADER)).toBe(false)
  })

  it('serves every request that names a session, and no line holds the id', async () => {
    const sid = await openSid()
    const again = await session('POST', named(sid))
    expect(again.status).toBe(201)
    expect(((await again.json()) as { sid: string }).sid).toBe(sid)
    expect((await chunk(named(sid), 'seq=0')).status).toBe(204)
    await new Promise((r) => setTimeout(r, 250))
    expect(intercom.frames).toHaveLength(1)
    expect((await session('DELETE', named(sid))).status).toBe(204)
    expect(intercom.ends).toEqual([7])
    expect((await chunk(named(sid), 'seq=1')).status).toBe(410)
    expect(everythingLogged()).not.toContain(sid)
  })

  it('judges the owner as it does for the query', async () => {
    const sid = await openSid()
    expect((await session('POST', named(sid, 'u2'))).status).toBe(410)
    expect((await chunk(named(sid, 'u2'), 'seq=0')).status).toBe(410)
    expect((await session('DELETE', named(sid, 'u2'))).status).toBe(204)
    expect(intercom.ends).toEqual([])
  })

  it('takes both when they say the same, and refuses them 400 when they differ', async () => {
    const sid = await openSid()
    expect((await chunk(named(sid), `sid=${sid}&seq=0`)).status).toBe(204)
    for (const res of [
      await session('POST', named(sid), '?sid=other'),
      await chunk(named('other'), `sid=${sid}&seq=1`),
      await session('DELETE', named('other'), `?sid=${sid}`),
    ]) {
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ reason: 'bad-request' })
    }
    expect(intercom.ends).toEqual([])
    expect(everythingLogged()).not.toContain(sid)
  })
})
