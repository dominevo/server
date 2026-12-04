/** The RTSP front relays a broker restream and carries the ONVIF audio backchannel. */
import { connect, createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { CameraGateway, TalkCodec } from '../../camera-bridge.js'
import { RecordingLogger } from '../../__tests__/fakes.js'
import { TalkRelay, withBackchannelTrack } from '../backchannel.js'
import { frame, headerOf, type RtspMessage, RtspParser, serialize } from '../parser.js'
import { startRtspFront, type RtspFrontHandle } from '../rtsp-front.js'

const AUTH = `Basic ${Buffer.from('nvr:secret').toString('base64')}`
const UPSTREAM_SDP = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=control:track1\r\n'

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
    talkStart: async () => {
      calls.push({ kind: 'start' })
    },
    talkPush: async (_id, _audio, codec, seq) => {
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

/** A fake broker restream: answers DESCRIBE with a fixed SDP and acknowledges everything else. */
async function fakeUpstream(seen: string[]): Promise<{ server: Server; port: number }> {
  const server = createServer((socket) => {
    const parser = new RtspParser()
    socket.on('data', (chunk: Buffer) => {
      for (const unit of parser.push(chunk)) {
        if (unit.kind !== 'message') continue
        seen.push(unit.startLine)
        const cseq = headerOf(unit, 'CSeq') ?? '0'
        const describe = unit.startLine.startsWith('DESCRIBE')
        const body = describe ? Buffer.from(UPSTREAM_SDP) : Buffer.alloc(0)
        socket.write(
          serialize({
            startLine: 'RTSP/1.0 200 OK',
            headers: [
              ['CSeq', cseq],
              ...(describe ? [['Content-Type', 'application/sdp'] as const] : []),
            ],
            body,
          }),
        )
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
  ): Promise<{ front: RtspFrontHandle; seen: string[]; upstreamPort: number }> {
    const seen: string[] = []
    const upstream = await fakeUpstream(seen)
    closers.push(() => new Promise<void>((resolve) => upstream.server.close(() => resolve())))
    const front = await startRtspFront(
      {
        deviceId: 11,
        port: 0,
        bindHost: '127.0.0.1',
        username: 'nvr',
        password: 'secret',
        profiles: [{ name: 'profile_0', upstreamUrl: `rtsp://127.0.0.1:${upstream.port}/11/high` }],
        backchannel,
        silenceMs: 60,
      },
      { gateway: gatewayRecording(calls), logger: new RecordingLogger() },
    )
    closers.push(() => front.close())
    return { front, seen, upstreamPort: upstream.port }
  }

  const describeHeaders = (
    extra: readonly (readonly [string, string])[] = [],
  ): readonly (readonly [string, string])[] => [['CSeq', '1'], ['Authorization', AUTH], ...extra]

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

  it('leaves the SDP untouched when the backchannel is not offered', () => {
    expect(withBackchannelTrack(UPSTREAM_SDP, false)).toBe(UPSTREAM_SDP)
  })
})
