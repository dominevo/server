import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../../stream-broker/egress-transcode-manager.js'
import { JpegFramePlane } from '../jpeg-frame-plane.js'
import { JpegLiveRefusedError } from '../jpeg-live-errors.js'
import { createWatchLiveHandler } from '../watch-live-handler.js'
import { createWatchLiveSessions, type WatchLiveSessions } from '../watch-live-sessions.js'
import { watchSessionViewerCounts } from '../../live-viewers.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9])

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
  } as unknown as IScopedLogger
  return l
}

interface Rig {
  readonly base: string
  readonly sessions: WatchLiveSessions
  readonly requests: JpegFrameRequest[]
  readonly released: string[]
  readonly planes: Map<string, JpegFramePlane>
  failNext: JpegLiveRefusedError | null
}

let server: Server
let rig: Rig

const as = (user: string, device = ''): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: user,
  [CALLER_DEVICE_BINDING_HEADER]: device,
  'content-type': 'application/json',
})

async function open(
  body: Record<string, unknown>,
  headers = as('u1'),
  deviceId = 7,
): Promise<Response> {
  return fetch(`${rig.base}/${String(deviceId)}/session`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ client: 'watch', slot: 'mid', w: 300, fps: 3, intent: 'play', ...body }),
  })
}

let talkRead: (deviceId: number) => Promise<boolean> = async () => true

beforeEach(async () => {
  const requests: JpegFrameRequest[] = []
  const released: string[] = []
  const planes = new Map<string, JpegFramePlane>()
  const state = { failNext: null as JpegLiveRefusedError | null }
  talkRead = async () => true
  const sessions = createWatchLiveSessions({
    logger: logger(),
    acquire: async (request): Promise<JpegFrameHandle> => {
      if (state.failNext !== null) {
        const err = state.failNext
        state.failNext = null
        throw err
      }
      requests.push(request)
      const key = `${String(request.deviceId)}:${request.slot}:${String(request.width)}:${String(request.fps)}`
      let plane = planes.get(key)
      if (plane === undefined || plane.ended !== null) {
        plane = new JpegFramePlane()
        plane.publish(JPEG)
        planes.set(key, plane)
      }
      return { pipelineKey: key, plane }
    },
    release: async (key) => {
      released.push(key)
    },
    sweepMs: 60_000,
  })
  const handler = createWatchLiveHandler({
    logger: logger(),
    sessions,
    pollMs: 40,
    talkSupported: (deviceId) => talkRead(deviceId),
  })
  server = createServer((req, res) => {
    void handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  rig = {
    base: `http://127.0.0.1:${String(port)}`,
    sessions,
    requests,
    released,
    planes,
    get failNext() {
      return state.failNext
    },
    set failNext(v) {
      state.failNext = v
    },
  }
})

afterEach(async () => {
  await rig.sessions.dispose()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('watch live: session', () => {
  it('snaps the request to the ladder and answers the negotiated session', async () => {
    const res = await open({ w: 300, fps: 3 })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body).toMatchObject({ w: 320, fps: 2, slot: 'mid' })
    expect(rig.requests).toEqual([
      { deviceId: 7, slot: 'mid', width: 320, fps: 2, liveIntent: true },
    ])
  })

  it('says talk from the talk plane read: bound to intercom is true, unbound false, unreadable false', async () => {
    talkRead = async () => true
    expect(await (await open({})).json()).toMatchObject({ talk: true })
    talkRead = async () => false
    expect(await (await open({})).json()).toMatchObject({ talk: false })
    talkRead = async () => {
      throw new Error('bindings unreadable')
    }
    const res = await open({})
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ talk: false })
  })

  it('wakes a battery camera only for intent play', async () => {
    await open({ intent: 'glance' })
    expect(rig.requests[0]?.liveIntent).toBe(false)
  })

  it('refuses an unreadable or out-of-shape body with 400', async () => {
    const res = await fetch(`${rig.base}/7/session`, {
      method: 'POST',
      headers: as('u1'),
      body: '{nope',
    })
    expect(res.status).toBe(400)
    expect(res.headers.get('x-live-refusal')).toBe('bad-request')
  })

  it('names a sleeping battery camera, its wake path and Retry-After', async () => {
    rig.failNext = new JpegLiveRefusedError(7, 'battery-asleep', 'asleep')
    const res = await open({ intent: 'glance' })
    expect(res.status).toBe(503)
    expect(res.headers.get('x-live-refusal')).toBe('battery-asleep')
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await res.json()).toMatchObject({ reason: 'battery-asleep', wakeable: true })
  })

  it('carries Retry-After on a capacity refusal', async () => {
    rig.failNext = new JpegLiveRefusedError(7, 'capacity', 'full')
    const res = await open({})
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).not.toBeNull()
  })

  it('supersedes the same client older session and keeps the shared child alive', async () => {
    const a = (await (await open({})).json()) as { sid: string }
    const b = (await (await open({})).json()) as { sid: string }
    expect(b.sid).not.toBe(a.sid)
    expect(rig.sessions.size()).toBe(1)
    // The release is of the OLD reference; the acquire of the new one came first.
    expect(rig.released).toEqual(['7:mid:320:2'])
    expect(rig.requests).toHaveLength(2)
    const gone = await fetch(`${rig.base}/7/frame?sid=${a.sid}`, { headers: as('u1') })
    expect(gone.status).toBe(410)
    expect(gone.headers.get('x-live-refusal')).toBe('session-gone')
  })

  it('refuses beyond the per-camera capacity by name', async () => {
    await rig.sessions.dispose()
    const capped = createWatchLiveSessions({
      logger: logger(),
      acquire: async (request) => ({
        pipelineKey: `k${String(request.deviceId)}`,
        plane: new JpegFramePlane(),
      }),
      release: async () => undefined,
      maxPerDevice: 1,
      sweepMs: 60_000,
    })
    await capped.open({
      deviceId: 7,
      owner: 'a|',
      request: { client: 'one', slot: 'mid', w: 320, fps: 2, intent: 'play' },
    })
    await expect(
      capped.open({
        deviceId: 7,
        owner: 'b|',
        request: { client: 'two', slot: 'mid', w: 320, fps: 2, intent: 'play' },
      }),
    ).rejects.toMatchObject({ reason: 'capacity' })
    await capped.dispose()
  })
})

describe('watch live: frame', () => {
  it('answers the latest at once when there is no after, with integer-ms headers', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    const res = await fetch(`${rig.base}/7/frame?sid=${sid}`, { headers: as('u1') })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(Buffer.from(await res.arrayBuffer()).equals(JPEG)).toBe(true)
    for (const name of ['x-frame-seq', 'x-frame-captured-at', 'x-server-now']) {
      expect(res.headers.get(name)).toMatch(/^\d+$/)
    }
    expect(res.headers.get('x-frame-width')).toBe('320')
  })

  it('answers 204 with the same seq and no-store when nothing is newer', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    const first = await fetch(`${rig.base}/7/frame?sid=${sid}`, { headers: as('u1') })
    const seq = first.headers.get('x-frame-seq') ?? ''
    const res = await fetch(`${rig.base}/7/frame?sid=${sid}&after=${seq}`, { headers: as('u1') })
    expect(res.status).toBe(204)
    expect(res.headers.get('x-frame-seq')).toBe(seq)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('serves a slow poller the NEWEST frame, never a backlog', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    const plane = rig.planes.get('7:mid:320:2')
    expect(plane).toBeDefined()
    const first = await fetch(`${rig.base}/7/frame?sid=${sid}`, { headers: as('u1') })
    const seq = first.headers.get('x-frame-seq') ?? ''
    plane?.publish(Buffer.from([0xff, 0xd8, 0x02, 0xff, 0xd9]))
    const last = plane?.publish(Buffer.from([0xff, 0xd8, 0x03, 0xff, 0xd9]))
    const res = await fetch(`${rig.base}/7/frame?sid=${sid}&after=${seq}`, { headers: as('u1') })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-frame-seq')).toBe(String(last?.seq))
  })

  it('supersedes a parked poll on the same sid with a 204', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    const first = await fetch(`${rig.base}/7/frame?sid=${sid}`, { headers: as('u1') })
    const seq = first.headers.get('x-frame-seq') ?? ''
    const url = `${rig.base}/7/frame?sid=${sid}&after=${seq}`
    const parked = fetch(url, { headers: as('u1') })
    await new Promise((r) => setTimeout(r, 5))
    const second = fetch(url, { headers: as('u1') })
    expect((await parked).status).toBe(204)
    expect((await second).status).toBe(204)
  })

  it('tells another principal, another camera and an unknown sid the session is gone', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    const other = await fetch(`${rig.base}/7/frame?sid=${sid}`, { headers: as('u2') })
    expect(other.status).toBe(410)
    const sameUserOtherDevice = await fetch(`${rig.base}/7/frame?sid=${sid}`, {
      headers: as('u1', 'phone-2'),
    })
    expect(sameUserOtherDevice.status).toBe(410)
    const otherCamera = await fetch(`${rig.base}/8/frame?sid=${sid}`, { headers: as('u1') })
    expect(otherCamera.status).toBe(410)
    const unknown = await fetch(`${rig.base}/7/frame?sid=nope`, { headers: as('u1') })
    expect(unknown.status).toBe(410)
  })

  it('answers 410 once the session idled out', async () => {
    await rig.sessions.dispose()
    let t = 1_000
    const idle = createWatchLiveSessions({
      logger: logger(),
      acquire: async () => ({ pipelineKey: 'k', plane: new JpegFramePlane() }),
      release: async () => undefined,
      now: () => t,
      sweepMs: 60_000,
      idleMs: 15_000,
    })
    const session = await idle.open({
      deviceId: 7,
      owner: 'u1|',
      request: { client: 'watch', slot: 'mid', w: 320, fps: 2, intent: 'play' },
    })
    expect(idle.get(session.sid, 7, 'u1|')).not.toBeNull()
    t += 15_001
    expect(idle.get(session.sid, 7, 'u1|')).toBeNull()
    await idle.dispose()
  })

  it('refuses a request without caller headers', async () => {
    const res = await fetch(`${rig.base}/7/session`, { method: 'POST', body: '{}' })
    expect(res.status).toBe(401)
  })

  it('ends the poll with a named refusal when the producer ended and cannot be replaced', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    rig.planes.get('7:mid:320:2')?.end('child exited')
    rig.failNext = new JpegLiveRefusedError(7, 'source-unavailable', 'gone')
    const res = await fetch(`${rig.base}/7/frame?sid=${sid}`, { headers: as('u1') })
    expect(res.status).toBe(503)
    expect(res.headers.get('x-live-refusal')).toBe('source-unavailable')
  })

  it('replaces an ended producer under the same sid', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    rig.planes.get('7:mid:320:2')?.end('child exited')
    const res = await fetch(`${rig.base}/7/frame?sid=${sid}`, { headers: as('u1') })
    expect(res.status).toBe(200)
  })
})

describe('watch live: close and tally', () => {
  it('DELETE releases the reference once and is idempotent', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    expect(watchSessionViewerCounts(rig.sessions.deviceIds()).get(7)).toBe(1)
    const del = await fetch(`${rig.base}/7/session?sid=${sid}`, {
      method: 'DELETE',
      headers: as('u1'),
    })
    expect(del.status).toBe(204)
    const again = await fetch(`${rig.base}/7/session?sid=${sid}`, {
      method: 'DELETE',
      headers: as('u1'),
    })
    expect(again.status).toBe(204)
    expect(rig.released).toEqual(['7:mid:320:2'])
    expect(rig.sessions.size()).toBe(0)
  })

  it('PATCH renegotiates the picture and releases the old reference', async () => {
    const { sid } = (await (await open({})).json()) as { sid: string }
    const res = await fetch(`${rig.base}/7/session?sid=${sid}`, {
      method: 'PATCH',
      headers: as('u1'),
      body: JSON.stringify({ w: 480, fps: 4 }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ sid, w: 480, fps: 4 })
    expect(rig.released).toEqual(['7:mid:320:2'])
  })
})
