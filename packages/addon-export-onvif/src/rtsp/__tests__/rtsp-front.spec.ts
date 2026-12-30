/** The RTSP front relays a broker restream and carries the ONVIF audio backchannel. */
import { connect, createServer, type Server, type Socket } from 'node:net'
import {
  parseConsumerUserAgent,
  SpeakerBusyError,
  TALK_REFUSED_IN_A_ROW_MAX,
  TALK_RETRY_FIRST_MS,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CameraGateway, TalkCodec } from '../../camera-bridge.js'
import { idlePtz, RecordingLogger } from '../../__tests__/fakes.js'
import { TalkRelay, withBackchannelTrack } from '../backchannel.js'
import { frame, headerOf, type RtspMessage, RtspParser, serialize } from '../parser.js'
import { startRtspFront, type RtspFrontConfig, type RtspFrontHandle } from '../rtsp-front.js'

const AUTH = `Basic ${Buffer.from('nvr:secret').toString('base64')}`
const UPSTREAM_SDP = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=control:track1\r\n'

/** What the fake source says about itself: its SDP, base and extra headers on every answer. */
interface SourceAnswer {
  readonly sdp: string
  readonly contentBase?: string
  readonly headers?: readonly (readonly [string, string])[]
}

interface TalkCall {
  readonly kind: 'start' | 'push' | 'end'
  readonly seq?: number
  readonly codec?: TalkCodec
}

function gatewayRecording(calls: TalkCall[]): CameraGateway {
  return {
    profiles: async () => [],
    capNames: async () => new Set(),
    snapshot: async () => null,
    ptzMove: async () => undefined,
    ptzStop: async () => undefined,
    ...idlePtz,
    talkStart: async () => {
      calls.push({ kind: 'start' })
      return 'talk-1'
    },
    talkPush: async (_id, sessionId, _audio, codec, seq) => {
      expect(sessionId).toBe('talk-1')
      calls.push({ kind: 'push', seq, codec })
      return true
    },
    talkEnd: async () => {
      calls.push({ kind: 'end' })
    },
    hubHost: async () => null,
    watchEvents: () => () => undefined,
  }
}

function rtp(seq: number, payloadType = 0): Buffer {
  const header = Buffer.alloc(12)
  header[0] = 0x80
  header[1] = payloadType
  header.writeUInt16BE(seq, 2)
  return Buffer.concat([header, Buffer.alloc(160, 0xff)])
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

/** The User-Agent of every request the fake restream received. */
const seenAgents: string[] = []

/** A fake broker restream: answers DESCRIBE with a fixed SDP and acknowledges everything else. */
async function fakeUpstream(
  seen: string[],
  flood = false,
  source: SourceAnswer = { sdp: UPSTREAM_SDP },
): Promise<{ server: Server; port: number }> {
  const server = createServer((socket) => {
    const parser = new RtspParser()
    // The front cutting a peer resets this socket; that is not a test failure.
    socket.on('error', () => undefined)
    socket.on('data', (chunk: Buffer) => {
      for (const unit of parser.push(chunk)) {
        if (unit.kind !== 'message') continue
        seen.push(unit.startLine)
        seenAgents.push(headerOf(unit, 'User-Agent') ?? '')
        const cseq = headerOf(unit, 'CSeq') ?? '0'
        const describe = unit.startLine.startsWith('DESCRIBE')
        const body = describe ? Buffer.from(source.sdp) : Buffer.alloc(0)
        const setup = unit.startLine.startsWith('SETUP')
        socket.write(
          serialize({
            startLine: 'RTSP/1.0 200 OK',
            headers: [
              ['CSeq', cseq],
              ...(describe ? [['Content-Type', 'application/sdp'] as const] : []),
              ...(describe && source.contentBase !== undefined
                ? [['Content-Base', source.contentBase] as const]
                : []),
              ...(setup ? [['Session', 'up123;timeout=60'] as const] : []),
              ...(source.headers ?? []),
            ],
            body,
          }),
        )
        if (flood && setup) {
          const chunk = frame(0, Buffer.alloc(60000))
          const pump = (): void => {
            while (!socket.destroyed && socket.write(chunk)) continue
            if (!socket.destroyed) socket.once('drain', pump)
          }
          pump()
        }
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (typeof address !== 'object' || address === null) throw new Error('no address')
  return { server, port: address.port }
}

class Client {
  private readonly parser = new RtspParser()
  private readonly waiting: ((m: RtspMessage) => void)[] = []
  private readonly queued: RtspMessage[] = []
  constructor(readonly socket: Socket) {
    socket.on('data', (chunk: Buffer) => {
      for (const unit of this.parser.push(chunk)) {
        if (unit.kind !== 'message') continue
        const next = this.waiting.shift()
        if (next) next(unit)
        else this.queued.push(unit)
      }
    })
  }
  static async open(port: number): Promise<Client> {
    const socket = connect(port, '127.0.0.1')
    await new Promise<void>((resolve) => socket.once('connect', resolve))
    return new Client(socket)
  }
  request(
    startLine: string,
    headers: readonly (readonly [string, string])[],
  ): Promise<RtspMessage> {
    this.socket.write(serialize({ startLine, headers, body: Buffer.alloc(0) }))
    const queued = this.queued.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise((resolve) => this.waiting.push(resolve))
  }
}

describe('rtsp front', () => {
  const closers: (() => Promise<void> | void)[] = []
  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close()
  })

  async function setup(
    backchannel: boolean,
    calls: TalkCall[],
    extra: Partial<RtspFrontConfig> & {
      flood?: boolean
      upstreamUrl?: string
      source?: SourceAnswer
    } = {},
  ): Promise<{
    front: RtspFrontHandle
    seen: string[]
    upstreamPort: number
    logger: RecordingLogger
  }> {
    const seen: string[] = []
    const logger = new RecordingLogger()
    const upstream = await fakeUpstream(seen, extra.flood === true, extra.source)
    closers.push(() => new Promise<void>((resolve) => upstream.server.close(() => resolve())))
    const front = await startRtspFront(
      {
        deviceId: 11,
        port: 0,
        bindHost: '127.0.0.1',
        username: 'nvr',
        password: 'secret',
        profiles: [
          {
            name: 'profile_0',
            upstreamUrl: extra.upstreamUrl ?? `rtsp://127.0.0.1:${upstream.port}/11/high`,
          },
        ],
        backchannel,
        silenceMs: 60,
        ...extra,
      },
      { gateway: gatewayRecording(calls), logger },
    )
    closers.push(() => front.close())
    return { front, seen, upstreamPort: upstream.port, logger }
  }

  const describeHeaders = (
    extra: readonly (readonly [string, string])[] = [],
  ): readonly (readonly [string, string])[] => [['CSeq', '1'], ['Authorization', AUTH], ...extra]

  it('declares itself to the broker as an onvif consumer, whatever the NVR calls itself', async () => {
    seenAgents.length = 0
    const { front } = await setup(false, [])
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    await client.request(
      `DESCRIBE rtsp://127.0.0.1:${front.port}/profile_0 RTSP/1.0`,
      describeHeaders([['User-Agent', 'SomeNvr/1.0']]),
    )
    expect(seenAgents).toHaveLength(1)
    expect(parseConsumerUserAgent(seenAgents[0] ?? '')).toMatchObject({
      kind: 'onvif',
      ownerAddonId: 'export-onvif',
    })
  })

  it('refuses a request without credentials', async () => {
    const { front } = await setup(true, [])
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    const response = await client.request(
      `DESCRIBE rtsp://127.0.0.1:${front.port}/profile_0 RTSP/1.0`,
      [['CSeq', '1']],
    )
    expect(response.startLine).toContain('401')
  })

  it('never sends the source host or its credentials to the client, and every front URL reaches its original', async () => {
    const leaky =
      'v=0\r\no=- 1796 1796 IN IP4 192.0.2.77\r\nc=IN IP4 192.0.2.77\r\n' +
      'a=control:rtsp://cam-user:cam-pass@192.0.2.77:554/Streaming/Channels/101\r\n' +
      'm=video 0 RTP/AVP 96\r\na=control:rtsp://cam-user:cam-pass@192.0.2.77:554/Streaming/Channels/101/trackID=1?transportmode=unicast\r\n' +
      'm=audio 0 RTP/AVP 0\r\na=control:trackID=2\r\n'
    const { front, seen, logger } = await setup(false, [], {
      source: {
        sdp: leaky,
        contentBase: 'rtsp://cam-user:cam-pass@192.0.2.77:554/Streaming/Channels/101/',
        headers: [
          ['Location', 'rtsp://cam-user:pa,ss@192.0.2.77:554/Streaming/Channels/101'],
          [
            'RTP-Info',
            'url=rtsp://cam-user:cam-pass@192.0.2.77:554/Streaming/Channels/101/trackID=1?transportmode=unicast;seq=7',
          ],
        ],
      },
    })
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    const base = `rtsp://127.0.0.1:${front.port}/profile_0`
    const bytesOf = (m: RtspMessage): string =>
      serialize({ startLine: m.startLine, headers: m.headers, body: m.body }).toString()
    const described = await client.request(`DESCRIBE ${base} RTSP/1.0`, describeHeaders())
    const sent = bytesOf(described)
    for (const secret of ['192.0.2.77', 'cam-user', 'cam-pass', 'pa,ss']) {
      expect(sent).not.toContain(secret)
    }
    expect(headerOf(described, 'Content-Base')).toBe(`${base}/`)
    expect(described.body.toString()).toContain('o=- 1796 1796 IN IP4 127.0.0.1')
    expect(described.body.toString()).toContain('c=IN IP4 127.0.0.1')
    expect(described.body.toString()).toContain('a=control:trackID=2')
    const controlOf = (n: number): string => {
      const found = described.body.toString().match(/a=control:(\S+)/g)?.[n] ?? ''
      return found.slice('a=control:'.length)
    }

    const first = await client.request(`SETUP ${controlOf(1)} RTSP/1.0`, [
      ['CSeq', '2'],
      ['Authorization', AUTH],
      ['Transport', 'RTP/AVP/TCP;unicast;interleaved=0-1'],
    ])
    expect(first.startLine).toContain('200')
    for (const secret of ['192.0.2.77', 'cam-pass', 'pa,ss']) {
      expect(bytesOf(first)).not.toContain(secret)
    }
    const relative = await client.request(`SETUP ${base}/trackID=2 RTSP/1.0`, [
      ['CSeq', '3'],
      ['Authorization', AUTH],
      ['Transport', 'RTP/AVP/TCP;unicast;interleaved=2-3'],
    ])
    expect(relative.startLine).toContain('200')
    const played = await client.request(`PLAY ${controlOf(0)} RTSP/1.0`, [
      ['CSeq', '4'],
      ['Authorization', AUTH],
    ])
    expect(played.startLine).toContain('200')
    const playedBytes = bytesOf(played)
    for (const secret of ['192.0.2.77', 'cam-user', 'cam-pass', 'pa,ss']) {
      expect(playedBytes).not.toContain(secret)
    }
    expect(headerOf(played, 'Location')).toBe(`${base}/101`)
    expect(headerOf(played, 'RTP-Info')).toMatch(new RegExp(`^url=${base}/trackID=1;seq=7$`))

    expect(seen).toContain(
      'SETUP rtsp://192.0.2.77:554/Streaming/Channels/101/trackID=1?transportmode=unicast RTSP/1.0',
    )
    expect(seen).toContain('SETUP rtsp://192.0.2.77:554/Streaming/Channels/101/trackID=2 RTSP/1.0')
    expect(seen).toContain('PLAY rtsp://192.0.2.77:554/Streaming/Channels/101 RTSP/1.0')
    expect(JSON.stringify(logger.lines)).not.toContain('cam-pass')
  })

  it('adds the backchannel track only when the client requires it and the camera has an intercom', async () => {
    const withIntercom = await setup(true, [])
    const a = await Client.open(withIntercom.front.port)
    closers.push(() => {
      a.socket.destroy()
    })
    const uri = (port: number): string => `DESCRIBE rtsp://127.0.0.1:${port}/profile_0 RTSP/1.0`
    const plain = await a.request(uri(withIntercom.front.port), describeHeaders())
    expect(plain.body.toString()).not.toContain('a=sendonly')
    expect(plain.body.toString()).toContain('m=video')

    const b = await Client.open(withIntercom.front.port)
    closers.push(() => {
      b.socket.destroy()
    })
    const required = await b.request(
      uri(withIntercom.front.port),
      describeHeaders([['Require', 'www.onvif.org/ver20/backchannel']]),
    )
    expect(required.body.toString()).toContain('a=sendonly')
    expect(required.body.toString()).toContain('a=control:backchannel')

    const without = await setup(false, [])
    const c = await Client.open(without.front.port)
    closers.push(() => {
      c.socket.destroy()
    })
    const refused = await c.request(
      uri(without.front.port),
      describeHeaders([['Require', 'www.onvif.org/ver20/backchannel']]),
    )
    expect(refused.startLine).toContain('551')
  })

  it('forwards backchannel RTP to the intercom in order and ends the talk on TEARDOWN', async () => {
    const calls: TalkCall[] = []
    const { front, seen } = await setup(true, calls)
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    const base = `rtsp://127.0.0.1:${front.port}/profile_0`
    const required: readonly (readonly [string, string])[] = [
      ['Require', 'www.onvif.org/ver20/backchannel'],
    ]
    await client.request(`DESCRIBE ${base} RTSP/1.0`, describeHeaders(required))
    const setupResponse = await client.request(`SETUP ${base}/backchannel RTSP/1.0`, [
      ['CSeq', '2'],
      ['Authorization', AUTH],
      ['Transport', 'RTP/AVP/TCP;unicast;interleaved=2-3'],
      ...required,
    ])
    expect(setupResponse.startLine).toContain('200')
    expect(seen.some((line) => line.startsWith('SETUP'))).toBe(false)

    client.socket.write(Buffer.concat([frame(2, rtp(7)), frame(2, rtp(8)), frame(2, rtp(9))]))
    await settle()
    expect(calls).toEqual([
      { kind: 'start' },
      { kind: 'push', seq: 7, codec: 'g711ulaw' },
      { kind: 'push', seq: 8, codec: 'g711ulaw' },
      { kind: 'push', seq: 9, codec: 'g711ulaw' },
    ])

    await client.request(`TEARDOWN ${base} RTSP/1.0`, [
      ['CSeq', '3'],
      ['Authorization', AUTH],
    ])
    await settle()
    expect(calls.at(-1)).toEqual({ kind: 'end' })
  })

  it('ends the talk when the client goes silent', async () => {
    const calls: TalkCall[] = []
    const relay = new TalkRelay({
      deviceId: 11,
      gateway: gatewayRecording(calls),
      logger: new RecordingLogger(),
      silenceMs: 40,
    })
    relay.onRtp(rtp(1))
    await settle()
    expect(relay.active).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(calls.at(-1)).toEqual({ kind: 'end' })
    expect(relay.active).toBe(false)
  })

  it('asks a camera that is busy once a second, not once a packet, and ends nothing', async () => {
    const calls: TalkCall[] = []
    const talkStart = vi.fn(async (): Promise<string> => {
      throw new SpeakerBusyError()
    })
    const relay = new TalkRelay({
      deviceId: 11,
      gateway: { ...gatewayRecording(calls), talkStart },
      logger: new RecordingLogger(),
    })
    for (let seq = 1; seq <= 5; seq += 1) relay.onRtp(rtp(seq))
    await relay.end()
    expect(talkStart).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([])
  })

  it('starts over when the camera takes nothing any more', async () => {
    const ended: string[] = []
    const talkStart = vi.fn(async () => `talk-${String(talkStart.mock.calls.length)}`)
    const relay = new TalkRelay({
      deviceId: 11,
      gateway: {
        ...gatewayRecording([]),
        talkStart,
        talkPush: async (_id, sessionId) => sessionId !== 'talk-1',
        talkEnd: async (_id, sessionId) => void ended.push(sessionId),
      },
      logger: new RecordingLogger(),
    })
    let seq = 0
    const say = async (packets: number): Promise<void> => {
      for (let i = 0; i < packets; i += 1) relay.onRtp(rtp((seq += 1)))
      await settle()
    }
    await say(TALK_REFUSED_IN_A_ROW_MAX - 1)
    expect(ended).toEqual([])
    await say(2)
    expect(ended).toEqual(['talk-1'])
    expect(relay.active).toBe(false)
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + TALK_RETRY_FIRST_MS)
    await say(TALK_REFUSED_IN_A_ROW_MAX + 1)
    later.mockRestore()
    expect(relay.active).toBe(true)
    expect(talkStart).toHaveBeenCalledTimes(2)
    await relay.end()
    expect(ended).toEqual(['talk-1', 'talk-2'])
  })

  it.each([
    ['never takes the sound', 6, async () => false],
    [
      'breaks at every packet',
      6,
      async () => {
        throw new Error('gone')
      },
    ],
  ])('a camera that %s for a minute is asked ever more rarely, and it is said once', async (_name, starts, talkPush) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const logger = new RecordingLogger()
    const talkStart = vi.fn(async () => 'talk')
    const gateway = { ...gatewayRecording([]), talkStart, talkPush }
    const relay = new TalkRelay({ deviceId: 11, gateway, logger })
    for (let ms = 0; ms < 60_000; ms += 20) {
      relay.onRtp(rtp((ms / 20) % 65_536))
      await new Promise((resolve) => setImmediate(resolve))
      vi.setSystemTime(Date.now() + 20)
    }
    await relay.end()
    vi.useRealTimers()
    expect(talkStart).toHaveBeenCalledTimes(starts)
    const said = logger.lines.filter(({ message }) => message.includes('starts over'))
    expect(said.filter(({ level }) => level === 'info')).toHaveLength(1)
  })

  it('says once that somebody else talks', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const logger = new RecordingLogger()
    const talkStart = vi.fn(async () => {
      throw new SpeakerBusyError()
    })
    const relay = new TalkRelay({
      deviceId: 11,
      gateway: { ...gatewayRecording([]), talkStart },
      logger,
    })
    for (let i = 0; i < 200; i += 1) {
      relay.onRtp(rtp(i))
      await new Promise((resolve) => setImmediate(resolve))
      vi.setSystemTime(Date.now() + 20)
    }
    await relay.end()
    vi.useRealTimers()
    expect(talkStart).toHaveBeenCalledTimes(4)
    expect(logger.lines.filter(({ message }) => message.includes('somebody else'))).toHaveLength(1)
  })

  it('leaves the SDP untouched when the backchannel is not offered', () => {
    expect(withBackchannelTrack(UPSTREAM_SDP, false)).toBe(UPSTREAM_SDP)
  })

  it('answers a backchannel SETUP before the video SETUP with the same Session id', async () => {
    const { front } = await setup(true, [])
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    const base = `rtsp://127.0.0.1:${front.port}/profile_0`
    const required: readonly (readonly [string, string])[] = [
      ['Require', 'www.onvif.org/ver20/backchannel'],
    ]
    await client.request(`DESCRIBE ${base} RTSP/1.0`, describeHeaders(required))
    const first = await client.request(`SETUP ${base}/backchannel RTSP/1.0`, [
      ['CSeq', '2'],
      ['Authorization', AUTH],
      ['Transport', 'RTP/AVP/TCP;unicast;interleaved=2-3'],
      ...required,
    ])
    const second = await client.request(`SETUP ${base}/track1 RTSP/1.0`, [
      ['CSeq', '3'],
      ['Authorization', AUTH],
      ['Transport', 'RTP/AVP/TCP;unicast;interleaved=0-1'],
    ])
    const idOf = (m: RtspMessage): string => (headerOf(m, 'Session') ?? '').split(';')[0] ?? ''
    expect(idOf(first)).not.toBe('')
    expect(idOf(second)).toBe(idOf(first))
  })

  it('drops a client that stays silent past the idle bound, and says so with the device tag', async () => {
    const { front, logger } = await setup(true, [], { idleMs: 80 })
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(logger.taggedWith(11).some((l) => /idle/i.test(l.message))).toBe(true)
  })

  it('cuts a peer that never drains instead of buffering for it', async () => {
    const { front, logger } = await setup(true, [], { flood: true, drainMs: 150 })
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    const base = `rtsp://127.0.0.1:${front.port}/profile_0`
    client.socket.pause()
    client.socket.write(
      serialize({
        startLine: `SETUP ${base}/track1 RTSP/1.0`,
        headers: [
          ['CSeq', '1'],
          ['Authorization', AUTH],
          ['Transport', 'RTP/AVP/TCP;unicast;interleaved=0-1'],
        ],
        body: Buffer.alloc(0),
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(logger.taggedWith(11).some((l) => /drain/i.test(l.message))).toBe(true)
  })

  it('keeps its close listeners bounded across many backpressure episodes', async () => {
    const warnings: string[] = []
    const onWarning = (w: Error): void => {
      warnings.push(w.name)
    }
    process.on('warning', onWarning)
    closers.push(() => {
      process.off('warning', onWarning)
    })
    const { front, logger } = await setup(true, [], { flood: true, drainMs: 10_000 })
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    const base = `rtsp://127.0.0.1:${front.port}/profile_0`
    client.socket.pause()
    client.socket.write(
      serialize({
        startLine: `SETUP ${base}/track1 RTSP/1.0`,
        headers: [
          ['CSeq', '1'],
          ['Authorization', AUTH],
          ['Transport', 'RTP/AVP/TCP;unicast;interleaved=0-1'],
        ],
        body: Buffer.alloc(0),
      }),
    )
    for (let cycle = 0; cycle < 25; cycle += 1) {
      await new Promise((resolve) => setTimeout(resolve, 40))
      client.socket.resume()
      await new Promise((resolve) => setTimeout(resolve, 40))
      client.socket.pause()
    }
    expect(warnings).not.toContain('MaxListenersExceededWarning')
    expect(logger.taggedWith(11).some((l) => /drain/i.test(l.message))).toBe(false)
  })

  it('warns once, tagged, when a source advertises more controls than the table holds', async () => {
    const controls = Array.from(
      { length: 300 },
      (_, i) => `m=video 0 RTP/AVP 96\r\na=control:rtsp://u:p@192.0.2.77:554/s/track${i}\r\n`,
    ).join('')
    const { front, logger } = await setup(false, [], { source: { sdp: `v=0\r\n${controls}` } })
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    const described = await client.request(
      `DESCRIBE rtsp://127.0.0.1:${front.port}/profile_0 RTSP/1.0`,
      describeHeaders(),
    )
    expect(described.startLine).toContain('200')
    expect(described.body.toString()).not.toContain('192.0.2.77')
    const full = logger.taggedWith(11).filter((l) => /table is full/.test(l.message))
    expect(full).toHaveLength(1)
  })

  it('does not wait forever for an upstream that never answers the connect', async () => {
    const { front, logger } = await setup(true, [], {
      connectMs: 100,
      upstreamUrl: 'rtsp://192.0.2.1:554/11/high',
    })
    const client = await Client.open(front.port)
    closers.push(() => {
      client.socket.destroy()
    })
    client.socket.write(
      serialize({
        startLine: `DESCRIBE rtsp://127.0.0.1:${front.port}/profile_0 RTSP/1.0`,
        headers: [
          ['CSeq', '1'],
          ['Authorization', AUTH],
        ],
        body: Buffer.alloc(0),
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(logger.taggedWith(11).some((l) => /upstream/i.test(l.message))).toBe(true)
  })
})
