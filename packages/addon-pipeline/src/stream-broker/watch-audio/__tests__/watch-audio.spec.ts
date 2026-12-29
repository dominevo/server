import { EventEmitter } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  type IScopedLogger,
  type WatchLiveSession,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AudioChild } from '../../aac/aac-encoder-child.js'
import { JpegFramePlane } from '../../jpeg-live/jpeg-frame-plane.js'
import { createWatchLiveHandler } from '../../jpeg-live/watch-live-handler.js'
import { createWatchLiveSessions } from '../../jpeg-live/watch-live-sessions.js'
import {
  createWatchAudioEncoders,
  type WatchAudioChunk,
  type WatchAudioEncoders,
} from '../watch-audio-encoder.js'
import { createWatchAudioPlane, type WatchAudioAvailability } from '../watch-audio-plane.js'
import { adtsFrame } from './adts-fixture.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9])

function logger(): IScopedLogger & { calls: string[] } {
  const calls: string[] = []
  const rec =
    (level: string) =>
    (msg: string, extra?: unknown): void => {
      calls.push(`${level} ${msg} ${JSON.stringify(extra ?? {})}`)
    }
  const l = {
    calls,
    debug: vi.fn(rec('debug')),
    info: vi.fn(rec('info')),
    warn: vi.fn(rec('warn')),
    error: vi.fn(rec('error')),
    child: () => l,
  } as unknown as IScopedLogger & { calls: string[] }
  return l
}

class FakeChild extends EventEmitter implements AudioChild {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly written: Buffer[] = []
  readonly stdin = {
    write: (chunk: Buffer): boolean => {
      this.written.push(chunk)
      return true
    },
    end: (): void => undefined,
    on: (): void => undefined,
    once: (): void => undefined,
  }
  killed: NodeJS.Signals | null = null
  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.killed = signal
    queueMicrotask(() => this.emit('exit', null, signal))
    return true
  }
  /** One second of audio. */
  speak(): void {
    this.stdout.write(Buffer.concat(Array.from({ length: 16 }, () => adtsFrame())))
  }
}

const PCM: WatchAudioChunk = { data: Buffer.alloc(3200), sampleRate: 16000, channels: 1 }

interface Rig {
  readonly base: string
  readonly log: ReturnType<typeof logger>
  readonly children: FakeChild[]
  readonly spawned: Array<{ command: string; args: readonly string[] }>
  readonly subscribed: number[]
  readonly unsubscribed: number[]
  readonly sessions: ReturnType<typeof createWatchLiveSessions>
  readonly encoders: WatchAudioEncoders
  availability: WatchAudioAvailability
  ffmpeg: string | null
  queue: WatchAudioChunk[]
  beforeAvailability: (() => Promise<unknown>) | null
}

let server: Server
let rig: Rig

const as = (): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: 'u1',
  [CALLER_DEVICE_BINDING_HEADER]: '',
  'content-type': 'application/json',
})

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function openSession(
  deviceId = 7,
  extraHeaders: Record<string, string> = {},
): Promise<WatchLiveSession> {
  const res = await fetch(`${rig.base}/live/${String(deviceId)}/session`, {
    method: 'POST',
    headers: { ...as(), ...extraHeaders },
    body: JSON.stringify({ client: 'watch', intent: 'play' }),
  })
  expect(res.status).toBe(200)
  return (await res.json()) as WatchLiveSession
}

/** The audio url's path under the test server's `/audio` mount. */
const audioPath = (s: WatchLiveSession): string =>
  (s.audio?.url ?? '').replace('/addon/stream-broker/live-audio', '/audio')

beforeEach(async () => {
  const log = logger()
  const children: FakeChild[] = []
  const spawned: Rig['spawned'] = []
  const subscribed: number[] = []
  const unsubscribed: number[] = []
  const state = {
    availability: 'available' as WatchAudioAvailability,
    ffmpeg: '/pinned/ffmpeg' as string | null,
    queue: [] as WatchAudioChunk[],
    beforeAvailability: null as (() => Promise<unknown>) | null,
  }
  const encoders = createWatchAudioEncoders({
    logger: log,
    source: {
      subscribe: async (deviceId) => {
        subscribed.push(deviceId)
        return {
          pull: async () => state.queue.splice(0),
          release: async () => {
            unsubscribed.push(deviceId)
          },
        }
      },
    },
    spawn: (command, args) => {
      spawned.push({ command, args })
      const child = new FakeChild()
      children.push(child)
      return child
    },
    ffmpegPath: () => state.ffmpeg,
    segmentMs: 1000,
    windowSegments: 5,
    lingerMs: 60,
    pullMs: 10,
  })
  let plane: ReturnType<typeof createWatchAudioPlane> | null = null
  const sessions = createWatchLiveSessions({
    logger: log,
    acquire: async (request) => {
      const p = new JpegFramePlane()
      p.publish(JPEG)
      return { pipelineKey: `${String(request.deviceId)}`, plane: p }
    },
    release: async () => undefined,
    onClosed: (s) => plane?.revoke(s.sid),
    sweepMs: 20,
    idleMs: 400,
  })
  plane = createWatchAudioPlane({
    logger: log,
    addonId: 'stream-broker',
    encoders,
    sessionAlive: (sid, deviceId) => sessions.alive(sid, deviceId),
    availability: async () => {
      await state.beforeAvailability?.()
      return state.availability
    },
    firstSegmentWaitMs: 300,
    maxRequestsPerWindow: 25,
  })
  const live = createWatchLiveHandler({
    logger: log,
    sessions,
    audio: plane,
    pollMs: 40,
    talkSupported: async () => true,
  })
  const audioHandler = plane.handler
  server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (url.startsWith('/audio')) {
      req.url = url.slice('/audio'.length)
      void audioHandler(req, res)
      return
    }
    req.url = url.slice('/live'.length)
    void live(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  rig = {
    base: `http://127.0.0.1:${String(port)}`,
    log,
    children,
    spawned,
    subscribed,
    unsubscribed,
    sessions,
    encoders,
    get availability() {
      return state.availability
    },
    set availability(v) {
      state.availability = v
    },
    get ffmpeg() {
      return state.ffmpeg
    },
    set ffmpeg(v) {
      state.ffmpeg = v
    },
    queue: state.queue,
    get beforeAvailability() {
      return state.beforeAvailability
    },
    set beforeAvailability(v) {
      state.beforeAvailability = v
    },
  }
})

afterEach(async () => {
  await rig.sessions.dispose()
  await rig.encoders.dispose()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

/** Feed audio until the camera's first segment exists. */
async function speakUntilSegment(): Promise<FakeChild> {
  rig.queue.push(PCM)
  for (let i = 0; i < 100 && rig.children.length === 0; i += 1) await wait(10)
  const child = rig.children[0] as FakeChild
  child.speak()
  return child
}

describe('watch audio: the session response', () => {
  it('carries audio.url, a root-absolute playlist path with a 128+ bit token, when the camera has audio', async () => {
    const session = await openSession()
    expect(session.audio?.url).toMatch(
      /^\/addon\/stream-broker\/live-audio\/7\/[A-Za-z0-9_-]{32,}\/index\.m3u8$/,
    )
  })

  it('omits audio when the camera has none', async () => {
    rig.availability = 'no-audio'
    const session = await openSession()
    expect(session).not.toHaveProperty('audio')
    expect(rig.subscribed).toEqual([])
  })

  it('omits audio for a camera served by another node and says why once, tagged', async () => {
    rig.availability = 'remote'
    await openSession()
    await openSession()
    const lines = rig.log.calls.filter((c) => c.includes('not offered'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('"deviceId":7')
    expect(lines[0]?.startsWith('debug')).toBe(true)
  })

  it('gives each session its own token', async () => {
    const a = await openSession(7)
    const b = await openSession(8)
    expect(a.audio?.url).not.toBe(b.audio?.url)
  })
})

describe('watch audio: the plane', () => {
  it('serves the playlist (no-store) and the segments (short max-age) behind the token', async () => {
    const session = await openSession()
    await speakUntilSegment()
    const playlist = await fetch(`${rig.base}${audioPath(session)}`)
    expect(playlist.status).toBe(200)
    expect(playlist.headers.get('cache-control')).toBe('no-store')
    expect(playlist.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
    const text = await playlist.text()
    expect(text).toContain('#EXT-X-TARGETDURATION:1')
    expect(text).toContain('#EXT-X-MEDIA-SEQUENCE:0')
    expect(text).not.toContain('ENDLIST')
    const segUrl = audioPath(session).replace('index.m3u8', 'seg-0.aac')
    const seg = await fetch(`${rig.base}${segUrl}`)
    expect(seg.status).toBe(200)
    expect(seg.headers.get('cache-control')).toBe('max-age=5')
    expect(seg.headers.get('content-type')).toBe('audio/aac')
    expect((await seg.arrayBuffer()).byteLength).toBeGreaterThan(300)
    expect(
      (await fetch(`${rig.base}${audioPath(session).replace('index.m3u8', 'seg-99.aac')}`)).status,
    ).toBe(404)
  })

  it('refuses an unknown token with 404 session-gone, no-store', async () => {
    const session = await openSession()
    const bad = audioPath(session).replace(/\/[A-Za-z0-9_-]{32,}\//, `/${'x'.repeat(32)}/`)
    const res = await fetch(`${rig.base}${bad}`)
    expect(res.status).toBe(404)
    expect(res.headers.get('x-live-refusal')).toBe('session-gone')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('kills the token with its session (DELETE) and releases the listener', async () => {
    const session = await openSession()
    await speakUntilSegment()
    expect((await fetch(`${rig.base}${audioPath(session)}`)).status).toBe(200)
    await fetch(`${rig.base}/live/7/session?sid=${session.sid}`, {
      method: 'DELETE',
      headers: as(),
    })
    const res = await fetch(`${rig.base}${audioPath(session)}`)
    expect(res.status).toBe(404)
    expect(res.headers.get('x-live-refusal')).toBe('session-gone')
    await wait(150)
    expect(rig.unsubscribed).toEqual([7])
  })

  it('kills the token of a superseded session', async () => {
    const first = await openSession()
    await openSession()
    expect((await fetch(`${rig.base}${audioPath(first)}`)).status).toBe(404)
  })

  it('audio fetches alone never keep a session alive: only a gated request does', async () => {
    const session = await openSession()
    await speakUntilSegment()
    // Audio fetches for longer than idleMs (400 ms): the session still idles out under them.
    for (let i = 0; i < 6; i += 1) {
      await fetch(`${rig.base}${audioPath(session)}`)
      await wait(100)
    }
    await wait(100)
    expect(rig.sessions.size()).toBe(0)
    const dead = await fetch(`${rig.base}${audioPath(session)}`)
    expect(dead.status).toBe(404)
    expect(dead.headers.get('x-live-refusal')).toBe('session-gone')
  })

  it('a gated request (the frame long-poll) keeps the session, and so the token, alive', async () => {
    const session = await openSession()
    await speakUntilSegment()
    for (let i = 0; i < 8; i += 1) {
      expect(
        (await fetch(`${rig.base}/live/7/frame?sid=${session.sid}`, { headers: as() })).status,
      ).toBe(200)
      expect((await fetch(`${rig.base}${audioPath(session)}`)).status).toBe(200)
      await wait(100)
    }
    expect(rig.sessions.size()).toBe(1)
  })

  it('a session that ends while the audio is being offered gets no token and no listener', async () => {
    rig.beforeAvailability = () => rig.sessions.dispose()
    const res = await fetch(`${rig.base}/live/7/session`, {
      method: 'POST',
      headers: as(),
      body: JSON.stringify({ client: 'watch', intent: 'play' }),
    })
    expect(res.status).toBe(410)
    expect(res.headers.get('x-live-refusal')).toBe('session-gone')
    await wait(200)
    expect(rig.unsubscribed).toEqual([7])
  })

  it('rate-limits a token, naming the reason', async () => {
    const session = await openSession()
    await speakUntilSegment()
    let last = 200
    let header: string | null = null
    for (let i = 0; i < 30; i += 1) {
      const res = await fetch(`${rig.base}${audioPath(session)}`)
      last = res.status
      header = res.headers.get('x-live-refusal')
      if (last === 429) break
    }
    expect(last).toBe(429)
    expect(header).toBe('rate-limited')
  })

  it('answers 429 before it reads the session', async () => {
    const session = await openSession()
    await speakUntilSegment()
    const alive = vi.spyOn(rig.sessions, 'alive')
    for (let i = 0; i < 25; i += 1) await fetch(`${rig.base}${audioPath(session)}`)
    alive.mockClear()
    const res = await fetch(`${rig.base}${audioPath(session)}`)
    expect(res.status).toBe(429)
    expect(alive).not.toHaveBeenCalled()
  })

  it('never writes a token to a log line', async () => {
    const session = await openSession()
    await speakUntilSegment()
    await fetch(`${rig.base}${audioPath(session)}`)
    await fetch(`${rig.base}${audioPath(session).replace('index.m3u8', 'seg-0.aac')}`)
    await fetch(`${rig.base}/live/7/session?sid=${session.sid}`, {
      method: 'DELETE',
      headers: as(),
    })
    await wait(100)
    const token = /\/([A-Za-z0-9_-]{32,})\//.exec(session.audio?.url ?? '')?.[1] ?? ''
    expect(token.length).toBeGreaterThanOrEqual(32)
    expect(rig.log.calls.filter((c) => c.includes(token))).toEqual([])
  })

  it('an encoder crash ends the audio but not the frame session', async () => {
    const session = await openSession()
    const child = await speakUntilSegment()
    expect((await fetch(`${rig.base}${audioPath(session)}`)).status).toBe(200)
    child.emit('exit', 1, null)
    await wait(30)
    const res = await fetch(`${rig.base}${audioPath(session)}`)
    expect(res.status).toBe(503)
    expect(res.headers.get('x-live-refusal')).toBe('source-unavailable')
    const frame = await fetch(`${rig.base}/live/7/frame?sid=${session.sid}`, { headers: as() })
    expect(frame.status).toBe(200)
    const died = rig.log.calls.find((c) => c.startsWith('warn watch audio: encoder died'))
    expect(died).toContain('"deviceId":7')
    expect(died).toContain('"code":1')
  })
})

describe('watch audio: the shared encoder', () => {
  it('runs ONE encoder for every listener of a camera, with the pinned ffmpeg', async () => {
    await openSession(7, {})
    await fetch(`${rig.base}/live/7/session`, {
      method: 'POST',
      headers: as(),
      body: JSON.stringify({ client: 'phone', intent: 'play' }),
    })
    await speakUntilSegment()
    expect(rig.subscribed).toEqual([7])
    expect(rig.spawned).toHaveLength(1)
    expect(rig.spawned[0]?.command).toBe('/pinned/ffmpeg')
    expect(rig.spawned[0]?.args).toEqual(
      (
        '-hide_banner -loglevel warning -f f32le -ar 16000 -ac 1 -i pipe:0 -vn -ac 1 -ar 16000 ' +
        '-c:a aac -profile:a aac_low -b:a 32k -f adts pipe:1'
      ).split(' '),
    )
    expect(rig.encoders.size()).toBe(1)
  })

  it('keeps the encoder through a linger after the last listener, then stops it and logs the exit', async () => {
    const session = await openSession()
    const child = await speakUntilSegment()
    await fetch(`${rig.base}/live/7/session?sid=${session.sid}`, {
      method: 'DELETE',
      headers: as(),
    })
    await wait(20)
    expect(child.killed).toBeNull()
    expect(rig.unsubscribed).toEqual([])
    await wait(150)
    expect(child.killed).toBe('SIGTERM')
    expect(rig.unsubscribed).toEqual([7])
    expect(rig.encoders.size()).toBe(0)
    const exit = rig.log.calls.find((c) => c.includes('watch audio: encoder exited'))
    expect(exit).toContain('"deviceId":7')
  })

  it('a listener that returns during the linger keeps the same encoder', async () => {
    const first = await openSession()
    const child = await speakUntilSegment()
    await fetch(`${rig.base}/live/7/session?sid=${first.sid}`, { method: 'DELETE', headers: as() })
    await wait(20)
    await openSession()
    await wait(150)
    expect(child.killed).toBeNull()
    expect(rig.spawned).toHaveLength(1)
    expect(rig.subscribed).toEqual([7])
  })

  it('restarts the encoder when the source format changes', async () => {
    await openSession()
    await speakUntilSegment()
    rig.queue.push({ ...PCM, sampleRate: 8000 })
    for (let i = 0; i < 100 && rig.spawned.length < 2; i += 1) await wait(10)
    expect(rig.spawned).toHaveLength(2)
    expect(rig.spawned[1]?.args).toContain('8000')
  })

  it('offers no audio and logs an error when the node has no pinned ffmpeg', async () => {
    rig.ffmpeg = null
    const session = await openSession()
    rig.queue.push(PCM)
    await wait(80)
    expect(rig.spawned).toHaveLength(0)
    expect(rig.log.calls.some((c) => c.startsWith('error') && c.includes('"deviceId":7'))).toBe(
      true,
    )
    const res = await fetch(`${rig.base}${audioPath(session)}`)
    expect(res.status).toBe(503)
  })

  it('drops chunks, with one rate-limited tagged line, when the encoder cannot take them', async () => {
    await openSession()
    const child = await speakUntilSegment()
    Object.defineProperty(child.stdin, 'writableLength', { value: 10_000_000 })
    const before = child.written.length
    for (let i = 0; i < 4; i += 1) {
      rig.queue.push(PCM)
      await wait(40)
    }
    expect(child.written.length).toBe(before)
    const lines = rig.log.calls.filter((c) => c.includes('chunks dropped'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('"deviceId":7')
  })

  it('puts the tail of stderr on the exit line of a dead encoder', async () => {
    await openSession()
    const child = await speakUntilSegment()
    child.stderr.write('Invalid argument: bad things\n')
    await wait(10)
    child.emit('exit', 1, null)
    await wait(20)
    const died = rig.log.calls.find((c) => c.startsWith('warn watch audio: encoder died'))
    expect(died).toContain('Invalid argument: bad things')
  })
})
