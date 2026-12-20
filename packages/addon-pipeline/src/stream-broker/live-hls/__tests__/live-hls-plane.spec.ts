import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import net from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  LIVE_HLS_KEEPALIVE_MS,
  LiveHlsSessionSchema,
  parseLiveHlsMediaPath,
  WATCH_LIVE_HEADERS,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { JpegAdmission } from '../../stream-broker/egress-transcode-manager.js'
import { createLiveHlsPlanes } from '../live-hls-plane.js'
import type { LiveHlsLease, LiveHlsProducers } from '../live-hls-producers.js'
import { LiveHlsRing } from '../live-hls-ring.js'
import { createLiveHlsSessions, type LiveHlsSessions } from '../live-hls-sessions.js'
import { LiveHlsTranscodeRequiredError } from '../egress-live-hls-source.js'
import { FakeLogger } from './fake-logger.js'

const SYNC = { durationMs: 250, independent: true }
const DELTA = { durationMs: 250, independent: false }
const MEDIA_PREFIX = '/addon/stream-broker/live-hls-media'

interface Rig {
  readonly base: string
  readonly port: number
  readonly ring: LiveHlsRing
  readonly sessions: LiveHlsSessions
  readonly log: FakeLogger
  readonly released: number[]
  readonly admitted: { intent: string; profile: string }[]
  readonly state: {
    clock: number
    admission: JpegAdmission
    acquireError: Error | null
  }
}

let server: Server

/** Sums the bytes a response handed to its socket, so a spec can see backpressure hold them back. */
function countWritten(res: ServerResponse): () => number {
  let total = 0
  const original = res.write.bind(res)
  vi.spyOn(res, 'write').mockImplementation((...args: Parameters<ServerResponse['write']>) => {
    const chunk = args[0]
    total += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
    return original(...args)
  })
  return () => total
}
let h: Rig

const as = (user: string): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: user,
  [CALLER_DEVICE_BINDING_HEADER]: '',
  'content-type': 'application/json',
})

async function boot(over: { ringBytes?: number } = {}): Promise<Rig> {
  const log = new FakeLogger()
  const ring = new LiveHlsRing({
    maxSegments: 3,
    maxBytes: over.ringBytes ?? 1 << 20,
    maxOpenSegmentBytes: over.ringBytes ?? 1 << 20,
  })
  ring.setInit(Uint8Array.from([9, 9, 9]))
  const released: number[] = []
  const admitted: Rig['admitted'] = []
  const state: Rig['state'] = { clock: 5_000_000, admission: { admit: true }, acquireError: null }
  const producers: Pick<LiveHlsProducers, 'acquire'> = {
    acquire: async (deviceId, profile): Promise<LiveHlsLease> => {
      if (state.acquireError !== null) throw state.acquireError
      return {
        deviceId,
        profile,
        ring,
        partTargetMs: 250,
        release: () => {
          released.push(deviceId)
        },
      }
    },
  }
  const sessions = createLiveHlsSessions({
    logger: log,
    producers,
    now: () => state.clock,
    sweepMs: 3_600_000,
  })
  const planes = createLiveHlsPlanes({
    logger: log,
    addonId: 'stream-broker',
    sessions,
    admit: async ({ intent, profile }) => {
      admitted.push({ intent, profile })
      return state.admission
    },
    blockingReloadTimeoutMs: 300,
    firstPlaylistWaitMs: 100,
    writeDeadlineMs: 200,
  })
  const route = (req: IncomingMessage, res: ServerResponse): void => {
    const url = req.url ?? '/'
    if (url.startsWith('/session')) {
      req.url = url.slice('/session'.length)
      void planes.session(req, res)
    } else {
      req.url = url.slice('/media'.length)
      void planes.media(req, res)
    }
  }
  server = createServer(route)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return {
    base: `http://127.0.0.1:${String(address.port)}`,
    port: address.port,
    ring,
    sessions,
    log,
    released,
    admitted,
    state,
  }
}

async function openSession(
  body: Record<string, unknown> = {},
  user = 'u1',
  device = 7,
): Promise<Response> {
  return fetch(`${h.base}/session/${String(device)}/session`, {
    method: 'POST',
    headers: as(user),
    body: JSON.stringify({ client: 'nce', ...body }),
  })
}

interface Opened {
  readonly sid: string
  readonly mediaBase: string
}

async function opened(body: Record<string, unknown> = {}): Promise<Opened> {
  const response = await openSession(body)
  expect(response.status).toBe(200)
  const session = LiveHlsSessionSchema.parse(await response.json())
  expect(session.url.startsWith(MEDIA_PREFIX)).toBe(true)
  return {
    sid: session.sid,
    mediaBase: `${h.base}/media${session.url.slice(MEDIA_PREFIX.length).replace(/\/index\.m3u8$/, '')}`,
  }
}

function seed(): void {
  h.ring.addPart(Uint8Array.from([1, 1]), SYNC)
  h.ring.addPart(Uint8Array.from([2, 2]), DELTA)
}

beforeEach(async () => {
  h = await boot()
})
afterEach(async () => {
  await h.sessions.dispose()
  h.ring.dispose()
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('live hls session plane', () => {
  it('opens a session: a token URL the media parser reads, the default profile and the keepalive window', async () => {
    const response = await openSession()
    const session = LiveHlsSessionSchema.parse(await response.json())
    expect(session.profile).toBe('low')
    expect(session.keepaliveMs).toBe(LIVE_HLS_KEEPALIVE_MS)
    expect(session.partTargetMs).toBe(250)
    const parsed = parseLiveHlsMediaPath(session.url.slice(MEDIA_PREFIX.length))
    expect(parsed).toMatchObject({ deviceId: 7, resource: 'playlist' })
    expect(h.admitted).toEqual([{ intent: 'glance', profile: 'low' }])
  })

  it('passes the intent to admission: play and glance reach it as asked', async () => {
    await openSession({ intent: 'play', profile: 'high' })
    expect(h.admitted).toEqual([{ intent: 'play', profile: 'high' }])
  })

  it('a glance on a sleeping battery camera is refused as wakeable and takes no producer lease', async () => {
    h.state.admission = { admit: false, reason: 'battery-asleep', detail: 'asleep' }
    const response = await openSession({ intent: 'glance' })
    expect(response.status).toBe(503)
    expect(response.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('battery-asleep')
    expect(await response.json()).toMatchObject({ reason: 'battery-asleep', wakeable: true })
    expect(h.sessions.size()).toBe(0)
  })

  it('refuses a caller the hub did not stamp', async () => {
    const response = await fetch(`${h.base}/session/7/session`, {
      method: 'POST',
      body: JSON.stringify({ client: 'nce' }),
    })
    expect(response.status).toBe(401)
  })

  it('a remux that must be encoded is refused as source-unavailable, never started', async () => {
    h.state.acquireError = new LiveHlsTranscodeRequiredError(7)
    const response = await openSession()
    expect(response.status).toBe(503)
    expect(response.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('source-unavailable')
  })

  it('PATCH keeps the session alive; another caller or an unknown sid is told it is gone', async () => {
    const { sid } = await opened()
    h.state.clock += LIVE_HLS_KEEPALIVE_MS - 1_000
    const patch = await fetch(`${h.base}/session/7/session?sid=${sid}`, {
      method: 'PATCH',
      headers: as('u1'),
    })
    expect(patch.status).toBe(200)
    const other = await fetch(`${h.base}/session/7/session?sid=${sid}`, {
      method: 'PATCH',
      headers: as('u2'),
    })
    expect(other.status).toBe(410)
    expect(other.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('session-gone')
  })

  it('DELETE closes the session and releases the producer; a second DELETE is still 204', async () => {
    const { sid } = await opened()
    const del = () =>
      fetch(`${h.base}/session/7/session?sid=${sid}`, { method: 'DELETE', headers: as('u1') })
    expect((await del()).status).toBe(204)
    expect(h.released).toEqual([7])
    expect((await del()).status).toBe(204)
  })

  it('logs every bodyless answer with the camera tag: 401, 204, and both 405s', async () => {
    const answered = (outcome: string) =>
      h.log.debug.mock.calls.some(
        ([message, extras]) =>
          message === 'live hls: request answered' &&
          extras?.tags?.deviceId === 7 &&
          extras.meta?.['outcome'] === outcome,
      )
    await fetch(`${h.base}/session/7/session`, { method: 'POST', body: '{}' })
    expect(answered('refusal')).toBe(true)
    await fetch(`${h.base}/session/7/session?sid=nope`, { method: 'DELETE', headers: as('u1') })
    expect(answered('delete-absent')).toBe(true)
    await fetch(`${h.base}/session/7/session`, { method: 'PUT', headers: as('u1') })
    expect(answered('405')).toBe(true)
    h.log.debug.mockClear()
    const { mediaBase } = await opened()
    await fetch(`${mediaBase}/index.m3u8`, { method: 'POST' })
    expect(answered('405')).toBe(true)
  })
})

describe('live hls media plane: the token', () => {
  it('serves the playlist, init, a part and a segment under the token', async () => {
    const { mediaBase } = await opened()
    seed()
    h.ring.addPart(Uint8Array.from([3, 3]), SYNC)
    const playlist = await fetch(`${mediaBase}/index.m3u8`)
    expect(playlist.status).toBe(200)
    expect(playlist.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
    const text = await playlist.text()
    expect(text).toContain('#EXT-X-PART:')
    expect(text).toContain('part-0.1.m4s')
    expect(
      Array.from(new Uint8Array(await (await fetch(`${mediaBase}/init.mp4`)).arrayBuffer())),
    ).toEqual([9, 9, 9])
    expect(
      Array.from(new Uint8Array(await (await fetch(`${mediaBase}/part-0.1.m4s`)).arrayBuffer())),
    ).toEqual([2, 2])
    expect(
      Array.from(new Uint8Array(await (await fetch(`${mediaBase}/seg-0.m4s`)).arrayBuffer())),
    ).toEqual([1, 1, 2, 2])
    expect((await fetch(`${mediaBase}/part-9.9.m4s`)).status).toBe(404)
  })

  it('an unknown token, or a token under another camera, is 404 session-gone', async () => {
    const { mediaBase } = await opened()
    const wrongCamera = mediaBase.replace('/7/', '/8/')
    for (const base of [wrongCamera, `${h.base}/media/7/${'A'.repeat(32)}`]) {
      const response = await fetch(`${base}/index.m3u8`)
      expect(response.status).toBe(404)
      expect(response.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('session-gone')
    }
  })

  it('the token dies with the session: after DELETE every resource is 404', async () => {
    const { sid, mediaBase } = await opened()
    seed()
    expect((await fetch(`${mediaBase}/init.mp4`)).status).toBe(200)
    await fetch(`${h.base}/session/7/session?sid=${sid}`, { method: 'DELETE', headers: as('u1') })
    expect((await fetch(`${mediaBase}/init.mp4`)).status).toBe(404)
    expect((await fetch(`${mediaBase}/index.m3u8`)).status).toBe(404)
  })

  it('a media fetch never extends the session: the window runs from the last PATCH', async () => {
    const { sid, mediaBase } = await opened()
    seed()
    h.state.clock += 10_000
    expect((await fetch(`${mediaBase}/index.m3u8`)).status).toBe(200)
    h.state.clock += 6_000
    const late = await fetch(`${mediaBase}/index.m3u8`)
    expect(late.status).toBe(404)
    expect(late.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('session-gone')
    expect(h.released).toEqual([7])
    expect(h.sessions.get(sid, 7, 'u1')).toBeNull()
  })

  it('a newer session of the same client kills the older token', async () => {
    const a = await opened()
    const b = await opened()
    seed()
    expect((await fetch(`${a.mediaBase}/init.mp4`)).status).toBe(404)
    expect((await fetch(`${b.mediaBase}/init.mp4`)).status).toBe(200)
  })

  it('the token is never written to a log line', async () => {
    const { mediaBase } = await opened()
    seed()
    await fetch(`${mediaBase}/index.m3u8`)
    await fetch(`${mediaBase}/seg-0.m4s`)
    const token = mediaBase.split('/').pop() ?? ''
    expect(token.length).toBeGreaterThanOrEqual(32)
    const written = JSON.stringify(
      [h.log.debug, h.log.info, h.log.warn, h.log.error].flatMap((spy) => spy.mock.calls),
    )
    expect(written).not.toContain(token)
  })
})

describe('live hls media plane: the blocking playlist reload', () => {
  const url = (mediaBase: string, query: string): string => `${mediaBase}/index.m3u8?${query}`

  it('holds a request for a part that does not exist yet and answers when it lands', async () => {
    const { mediaBase } = await opened()
    seed()
    const pending = fetch(url(mediaBase, '_HLS_msn=0&_HLS_part=2'))
    await new Promise((resolve) => setTimeout(resolve, 60))
    h.ring.addPart(Uint8Array.from([4, 4]), DELTA)
    const response = await pending
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('part-0.2.m4s')
  })

  it('a segment further ahead than a live edge can reach is a client error (400)', async () => {
    const { mediaBase } = await opened()
    seed()
    const response = await fetch(url(mediaBase, '_HLS_msn=50'))
    expect(response.status).toBe(400)
    expect(response.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('bad-request')
  })

  it('a part that never arrives times out as 503 with Retry-After', async () => {
    const { mediaBase } = await opened()
    seed()
    const response = await fetch(url(mediaBase, '_HLS_msn=0&_HLS_part=9'))
    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).not.toBeNull()
  })

  it('a part that can never exist is answered with the CURRENT playlist, not an error', async () => {
    const { mediaBase } = await opened()
    seed()
    const pending = fetch(url(mediaBase, '_HLS_msn=0&_HLS_part=2'))
    await new Promise((resolve) => setTimeout(resolve, 40))
    h.ring.addPart(Uint8Array.from([5, 5]), SYNC)
    const response = await pending
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('seg-0.m4s')
    expect(text).toContain('part-1.0.m4s')
  })

  it('a producer that ends while a request waits is a refusal (producer-failed)', async () => {
    const { mediaBase } = await opened()
    seed()
    const pending = fetch(url(mediaBase, '_HLS_msn=0&_HLS_part=2'))
    await new Promise((resolve) => setTimeout(resolve, 40))
    h.ring.end('remux-ended')
    const response = await pending
    expect(response.status).toBe(503)
    expect(response.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('producer-failed')
  })

  it('a disposed ring is session-gone, answered 404 like every dead token', async () => {
    const { mediaBase } = await opened()
    seed()
    const pending = fetch(url(mediaBase, '_HLS_msn=0&_HLS_part=2'))
    await new Promise((resolve) => setTimeout(resolve, 40))
    h.ring.dispose()
    const response = await pending
    expect(response.status).toBe(404)
    expect(response.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('session-gone')
  })

  it('a malformed query is 400, and a part without a segment is 400', async () => {
    const { mediaBase } = await opened()
    seed()
    for (const query of ['_HLS_msn=abc', '_HLS_part=1', '_HLS_msn=0&_HLS_part=-1']) {
      expect((await fetch(url(mediaBase, query))).status).toBe(400)
    }
  })

  it('the first playlist waits for the first part, then 503s when none comes', async () => {
    const { mediaBase } = await opened()
    const empty = await fetch(`${mediaBase}/index.m3u8`)
    expect(empty.status).toBe(503)
    expect(empty.headers.get(WATCH_LIVE_HEADERS.refusal)).toBe('source-unavailable')
  })
})

describe('live hls media plane: write with drain (D447)', () => {
  it('cuts a peer that never takes a segment, and logs the cut with the camera tag', async () => {
    await h.sessions.dispose()
    h.ring.dispose()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    h = await boot({ ringBytes: 200 * 1024 * 1024 })
    const { mediaBase } = await opened()
    h.ring.addPart(new Uint8Array(96 * 1024 * 1024), SYNC)
    h.ring.addPart(Uint8Array.from([1]), SYNC)
    const path = new URL(`${mediaBase}/seg-0.m4s`).pathname.replace('/media', '/media')
    let written: () => number = () => 0
    server.prependListener('request', (_req, res) => {
      written = countWritten(res)
    })
    const socket = net.connect(h.port, '127.0.0.1')
    socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`)
    socket.pause()
    await vi.waitFor(() =>
      expect(h.log.warn).toHaveBeenCalledWith(
        'live hls: peer did not drain — cut',
        expect.objectContaining({ tags: { deviceId: 7 } }),
      ),
    )
    // The drain wait is what stops the writes: without it all 96 MiB would have been handed over.
    expect(written()).toBeLessThan(24 * 1024 * 1024)
    expect(written()).toBeGreaterThan(0)
    socket.destroy()
  })
})
