import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CastConnection, type CastTransport } from '../cast/connection.js'
import { CastFrameDecoder, encodeCastFrame } from '../cast/framing.js'
import {
  type CastReceiverSnapshot,
  NS_CONNECTION,
  NS_HEARTBEAT,
  NS_MEDIA,
  NS_RECEIVER,
} from '../cast/messages.js'

interface Sent {
  readonly namespace: string
  readonly destinationId: string
  readonly body: Record<string, unknown>
}

class FakeTransport implements CastTransport {
  readonly sent: Sent[] = []
  closed = false
  private data: ((buf: Buffer) => void) | null = null
  private close_: (() => void) | null = null
  private readonly decoder = new CastFrameDecoder()

  write(buf: Buffer): void {
    for (const f of this.decoder.push(buf)) {
      this.sent.push({
        namespace: f.namespace,
        destinationId: f.destinationId,
        body: JSON.parse(f.payload),
      })
    }
  }
  onData(cb: (buf: Buffer) => void): void {
    this.data = cb
  }
  onClose(cb: () => void): void {
    this.close_ = cb
  }
  close(): void {
    this.closed = true
  }
  /** The receiver says something. */
  receive(namespace: string, body: object, source = 'receiver-0'): void {
    this.data?.(
      encodeCastFrame({
        sourceId: source,
        destinationId: 'sender-0',
        namespace,
        payload: JSON.stringify(body),
      }),
    )
  }
  drop(): void {
    this.close_?.()
  }
  last(type: string): Sent {
    const hit = [...this.sent].reverse().find((s) => s.body['type'] === type)
    if (!hit) throw new Error(`no ${type} sent`)
    return hit
  }
}

const logger: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

const APP = { appId: 'CC1AD845', sessionId: 'sess-1', transportId: 'web-9' }

async function launched(t: FakeTransport, c: CastConnection) {
  const p = c.launchDefaultReceiver()
  const reqId = Number(t.last('LAUNCH').body['requestId'])
  t.receive(NS_RECEIVER, {
    type: 'RECEIVER_STATUS',
    requestId: reqId,
    status: { applications: [APP], volume: { level: 0.4, muted: false } },
  })
  return p
}

const KNOWN_FRAME = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x22]), // length 34, big-endian
  Buffer.from([0x08, 0x00]), // 1 protocol_version = CASTV2_1_0
  Buffer.from([0x12, 0x08]),
  Buffer.from('sender-0'), // 2 source_id
  Buffer.from([0x1a, 0x0a]),
  Buffer.from('receiver-0'), // 3 destination_id
  Buffer.from([0x22, 0x02]),
  Buffer.from('ns'), // 4 namespace
  Buffer.from([0x28, 0x00]), // 5 payload_type = STRING
  Buffer.from([0x32, 0x02]),
  Buffer.from('{}'), // 6 payload_utf8
])

describe('cast framing', () => {
  it('encodes to the exact wire bytes', () => {
    const out = encodeCastFrame({
      sourceId: 'sender-0',
      destinationId: 'receiver-0',
      namespace: 'ns',
      payload: '{}',
    })
    expect(out.toString('hex')).toBe(KNOWN_FRAME.toString('hex'))
  })

  it('decodes fixed bytes, skipping unknown fields and flagging a binary payload', () => {
    const [frame] = new CastFrameDecoder().push(KNOWN_FRAME)
    expect(frame).toEqual({
      sourceId: 'sender-0',
      destinationId: 'receiver-0',
      namespace: 'ns',
      payloadType: 'string',
      payload: '{}',
    })
    // field 9 (varint, unknown) then payload_type 1 and payload_binary (field 7)
    const body = Buffer.concat([
      Buffer.from([0x48, 0x05]),
      Buffer.from([0x22, 0x02]),
      Buffer.from('ns'),
      Buffer.from([0x28, 0x01]),
      Buffer.from([0x3a, 0x02, 0xde, 0xad]),
    ])
    const [bin] = new CastFrameDecoder().push(
      Buffer.concat([Buffer.from([0, 0, 0, body.length]), body]),
    )
    expect(bin).toMatchObject({ namespace: 'ns', payloadType: 'binary', payload: '' })
  })

  it('round-trips a message, split across chunks', () => {
    const buf = encodeCastFrame({
      sourceId: 'sender-0',
      destinationId: 'receiver-0',
      namespace: NS_HEARTBEAT,
      payload: '{"type":"PING","é":"日本"}',
    })
    const d = new CastFrameDecoder()
    expect(d.push(buf.subarray(0, 7))).toEqual([])
    const out = d.push(Buffer.concat([buf.subarray(7), buf]))
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual({
      sourceId: 'sender-0',
      destinationId: 'receiver-0',
      namespace: NS_HEARTBEAT,
      payloadType: 'string',
      payload: '{"type":"PING","é":"日本"}',
    })
  })
})

describe('CastConnection', () => {
  let t: FakeTransport
  let c: CastConnection
  beforeEach(() => {
    vi.useFakeTimers()
    t = new FakeTransport()
    c = new CastConnection(t, logger, 7)
  })
  afterEach(() => {
    c.close()
    vi.useRealTimers()
  })

  it('connects the platform, then the launched app, in order', async () => {
    c.connect()
    expect(t.sent[0]).toMatchObject({
      namespace: NS_CONNECTION,
      destinationId: 'receiver-0',
      body: { type: 'CONNECT' },
    })
    const session = await launched(t, c)
    expect(session).toEqual(APP)
    expect(t.last('LAUNCH')).toMatchObject({
      namespace: NS_RECEIVER,
      body: { appId: 'CC1AD845' },
    })
    const appConnect = t.sent.find((s) => s.destinationId === 'web-9')
    expect(appConnect).toMatchObject({ namespace: NS_CONNECTION, body: { type: 'CONNECT' } })
    const order = t.sent.map((s) => `${s.namespace}:${s.body['type']}`)
    expect(order.indexOf(`${NS_CONNECTION}:CONNECT`)).toBeLessThan(
      order.indexOf(`${NS_RECEIVER}:LAUNCH`),
    )
  })

  it('does not resolve a launch until a status carries the app', async () => {
    c.connect()
    let done = false
    const p = c.launchDefaultReceiver().then((s) => {
      done = true
      return s
    })
    const reqId = Number(t.last('LAUNCH').body['requestId'])
    t.receive(NS_RECEIVER, {
      type: 'RECEIVER_STATUS',
      requestId: reqId,
      status: { applications: [] },
    })
    await Promise.resolve()
    expect(done).toBe(false)
    t.receive(NS_RECEIVER, {
      type: 'RECEIVER_STATUS',
      requestId: reqId,
      status: { applications: [APP] },
    })
    await expect(p).resolves.toEqual(APP)
  })

  it('LOAD carries start time in seconds, content type, text tracks and active ids', async () => {
    c.connect()
    await launched(t, c)
    const p = c.load({
      mediaId: 'https://hub.example/stream.mp4',
      contentType: 'video/mp4',
      startPositionMs: 90_500,
      title: 'Film',
      subtitles: [
        { url: 'https://hub.example/en.vtt', language: 'en', label: 'English', format: 'webvtt' },
        { url: 'https://hub.example/it.vtt', language: null, label: 'Italiano', format: 'webvtt' },
      ],
      activeSubtitleIndex: 1,
    })
    const load = t.last('LOAD')
    expect(load.namespace).toBe(NS_MEDIA)
    expect(load.destinationId).toBe('web-9')
    expect(load.body).toMatchObject({
      sessionId: 'sess-1',
      autoplay: true,
      currentTime: 90.5,
      activeTrackIds: [2],
      media: {
        contentId: 'https://hub.example/stream.mp4',
        contentType: 'video/mp4',
        metadata: { title: 'Film' },
        tracks: [
          {
            trackId: 1,
            type: 'TEXT',
            trackContentType: 'text/vtt',
            trackContentId: 'https://hub.example/en.vtt',
            language: 'en',
          },
          { trackId: 2, type: 'TEXT', trackContentId: 'https://hub.example/it.vtt' },
        ],
      },
    })
    t.receive(
      NS_MEDIA,
      {
        type: 'MEDIA_STATUS',
        requestId: load.body['requestId'],
        status: [{ mediaSessionId: 5, playerState: 'BUFFERING' }],
      },
      'web-9',
    )
    await expect(p).resolves.toBeUndefined()
  })

  it('maps MEDIA_STATUS to a snapshot (ms) and drives the media session', async () => {
    c.connect()
    await launched(t, c)
    const seen: CastReceiverSnapshot[] = []
    c.onStatus((s) => seen.push(s))
    t.receive(
      NS_MEDIA,
      {
        type: 'MEDIA_STATUS',
        requestId: 0,
        status: [
          {
            mediaSessionId: 5,
            playerState: 'PLAYING',
            currentTime: 12.25,
            media: { contentId: 'u', duration: 600 },
          },
        ],
      },
      'web-9',
    )
    expect(seen.at(-1)).toEqual({
      appId: 'CC1AD845',
      sessionId: 'sess-1',
      playerState: 'PLAYING',
      idleReason: null,
      currentTimeMs: 12_250,
      positionReportedAtMs: Date.now(),
      mediaPending: false,
      durationMs: 600_000,
      contentId: 'u',
      volume: 0.4,
      muted: false,
    })
    void c.seek(30_000).catch(() => undefined)
    expect(t.last('SEEK').body).toMatchObject({ mediaSessionId: 5, currentTime: 30 })
    void c.pause().catch(() => undefined)
    expect(t.last('PAUSE').body).toMatchObject({ mediaSessionId: 5 })
    void c.play().catch(() => undefined)
    expect(t.last('PLAY').body).toMatchObject({ mediaSessionId: 5 })
    void c.setActiveTracks([1]).catch(() => undefined)
    expect(t.last('EDIT_TRACKS_INFO').body).toMatchObject({
      mediaSessionId: 5,
      activeTrackIds: [1],
    })
    void c.stop().catch(() => undefined)
    expect(t.last('STOP').namespace).toBe(NS_MEDIA)
  })

  it('INVALID_REQUEST rejects that call only', async () => {
    c.connect()
    await launched(t, c)
    t.receive(
      NS_MEDIA,
      {
        type: 'MEDIA_STATUS',
        requestId: 0,
        status: [{ mediaSessionId: 5, playerState: 'PLAYING' }],
      },
      'web-9',
    )
    const a = c.seek(1000)
    const aId = t.last('SEEK').body['requestId']
    const b = c.pause()
    const bId = t.last('PAUSE').body['requestId']
    t.receive(
      NS_MEDIA,
      { type: 'INVALID_REQUEST', requestId: aId, reason: 'INVALID_COMMAND' },
      'web-9',
    )
    await expect(a).rejects.toThrow(/INVALID_REQUEST/)
    t.receive(
      NS_MEDIA,
      {
        type: 'MEDIA_STATUS',
        requestId: bId,
        status: [{ mediaSessionId: 5, playerState: 'PAUSED' }],
      },
      'web-9',
    )
    await expect(b).resolves.toBeUndefined()
  })

  it('answers a receiver PING and pings every 5 s', () => {
    c.connect()
    t.receive(NS_HEARTBEAT, { type: 'PING' })
    expect(t.last('PONG').namespace).toBe(NS_HEARTBEAT)
    vi.advanceTimersByTime(5000)
    expect(t.last('PING').namespace).toBe(NS_HEARTBEAT)
  })

  it('a missed PONG closes and emits gone after 15 s; a PONG keeps it alive', () => {
    const gone = vi.fn()
    c.onGone(gone)
    c.connect()
    vi.advanceTimersByTime(10_000)
    t.receive(NS_HEARTBEAT, { type: 'PONG' })
    vi.advanceTimersByTime(10_000)
    expect(gone).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(gone).toHaveBeenCalledTimes(1)
    expect(t.closed).toBe(true)
  })

  describe('idle screen', () => {
    const status = (app: Record<string, unknown>) => ({
      type: 'RECEIVER_STATUS',
      status: { applications: [app] },
    })
    const lastApp = (c: CastConnection, t: FakeTransport, app: Record<string, unknown>) => {
      const seen: CastReceiverSnapshot[] = []
      c.onStatus((s) => seen.push(s))
      t.receive(NS_RECEIVER, status(app))
      return seen.at(-1)
    }

    it('an application flagged isIdleScreen is no running app', () => {
      c.connect()
      const snap = lastApp(c, t, {
        appId: 'E8C28D3C',
        sessionId: 's-idle',
        transportId: 'web-1',
        isIdleScreen: true,
        displayName: 'Backdrop',
      })
      expect(snap).toMatchObject({ appId: null, sessionId: null })
    })

    it('the Backdrop app is idle even when the flag is absent', () => {
      c.connect()
      const snap = lastApp(c, t, { appId: 'E8C28D3C', sessionId: 's-idle', transportId: 'web-1' })
      expect(snap).toMatchObject({ appId: null, sessionId: null })
    })

    it('a real other app is still reported', () => {
      c.connect()
      const snap = lastApp(c, t, {
        appId: 'ABCD1234',
        sessionId: 's-x',
        transportId: 'web-2',
        isIdleScreen: false,
        displayName: 'Other',
      })
      expect(snap).toMatchObject({ appId: 'ABCD1234', sessionId: 's-x' })
    })
  })

  it('a CLOSE from the app clears the session and keeps the connection', async () => {
    const gone = vi.fn()
    c.onGone(gone)
    c.connect()
    await launched(t, c)
    const seen: CastReceiverSnapshot[] = []
    c.onStatus((s) => seen.push(s))
    t.receive(NS_CONNECTION, { type: 'CLOSE' }, 'web-9')
    expect(gone).not.toHaveBeenCalled()
    expect(t.closed).toBe(false)
    expect(seen.at(-1)).toMatchObject({ appId: null, sessionId: null, playerState: null })
    await expect(c.pause()).rejects.toThrow(/no receiver app/)
  })

  it('a CLOSE from the platform ends the connection', () => {
    const gone = vi.fn()
    c.onGone(gone)
    c.connect()
    t.receive(NS_CONNECTION, { type: 'CLOSE' }, 'receiver-0')
    expect(gone).toHaveBeenCalledTimes(1)
    expect(t.closed).toBe(true)
  })

  it('fails the matching request on an unrecognised reply and warns', async () => {
    c.connect()
    await launched(t, c)
    t.receive(
      NS_MEDIA,
      {
        type: 'MEDIA_STATUS',
        requestId: 0,
        status: [{ mediaSessionId: 5, playerState: 'PLAYING' }],
      },
      'web-9',
    )
    const a = c.pause()
    const id = t.last('PAUSE').body['requestId']
    t.receive(NS_MEDIA, { type: 'SOMETHING_NEW', requestId: id }, 'web-9')
    await expect(a).rejects.toThrow(/SOMETHING_NEW/)
    expect(logger.warn).toHaveBeenCalledWith(
      'cast reply not recognised',
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })

  it('emits gone when the socket closes', () => {
    const gone = vi.fn()
    c.onGone(gone)
    c.connect()
    t.drop()
    expect(gone).toHaveBeenCalledTimes(1)
  })
  it('sets volume and mute on the platform receiver, as a level in 0..1', async () => {
    c.connect()
    const vol = c.setVolume(0.35)
    const volReq = t.last('SET_VOLUME')
    expect(volReq.namespace).toBe(NS_RECEIVER)
    expect(volReq.destinationId).toBe('receiver-0')
    expect(volReq.body['volume']).toEqual({ level: 0.35 })
    t.receive(NS_RECEIVER, {
      type: 'RECEIVER_STATUS',
      requestId: volReq.body['requestId'],
      status: { volume: { level: 0.35, muted: false } },
    })
    await vol
    const mute = c.setMuted(true)
    const muteReq = t.last('SET_VOLUME')
    expect(muteReq.body['volume']).toEqual({ muted: true })
    t.receive(NS_RECEIVER, {
      type: 'RECEIVER_STATUS',
      requestId: muteReq.body['requestId'],
      status: { volume: { level: 0.35, muted: true } },
    })
    await mute
  })
  it('connect() opens the platform connection, then asks for the receiver status', () => {
    c.connect()
    const [first, second] = t.sent
    expect(first).toMatchObject({
      namespace: NS_CONNECTION,
      destinationId: 'receiver-0',
      body: { type: 'CONNECT' },
    })
    expect(second).toMatchObject({
      namespace: NS_RECEIVER,
      destinationId: 'receiver-0',
      body: { type: 'GET_STATUS' },
    })
  })
})
