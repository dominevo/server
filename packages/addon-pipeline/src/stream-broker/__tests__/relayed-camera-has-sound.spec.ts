/**
 * A camera that lives on another node has sound here (planning#1368, D1324).
 *
 * The chain is real, over real sockets: a camera, the broker of the node that owns it, and the
 * relay of this node. Only the capability call that returns the restream url is answered by hand.
 */
import * as net from 'node:net'
import type { BrokerConsumerAttribution, EncodedPacket } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RelaySoundLeg } from '../rtsp/relay-sound-leg.js'
import { type BrokerWarmUp, RtspListenServer } from '../rtsp/rtsp-listen-server.js'
import { RtspRestreamer } from '../rtsp/rtsp-restreamer.js'
import type { SdpAudioTrack } from '../rtsp/sdp-parser.js'
import { copyOwned } from '../stream-broker/owned-buffer.js'
import type { SoundPacket, SoundPresence } from '../stream-broker/sound-tap.js'
import { StreamBroker } from '../stream-broker/stream-broker.js'
import {
  type IStreamBrokerWithSourceProvider,
  type RelayOwnerApi,
  RemoteEncodedSourceBroker,
} from '../webrtc/remote-encoded-source-broker.js'
import { cameraPictures, RecordingConsumer, specLogger, UNSTATED } from './fixtures/gop-stream.js'

const VIDEO = ['v=0', 'm=video 0 RTP/AVP 96', 'a=rtpmap:96 H264/90000', 'a=control:trackID=0']
const G711 = ['m=audio 0 RTP/AVP 0', 'a=rtpmap:0 PCMU/8000', 'a=control:trackID=1']
const AAC = [
  'm=audio 0 RTP/AVP 97',
  'a=rtpmap:97 MPEG4-GENERIC/16000/1',
  'a=fmtp:97 streamtype=5;mode=AAC-hbr;config=1408;sizeLength=13;indexLength=3;indexDeltaLength=3',
  'a=control:trackID=1',
]
const KEEPS_WARM: BrokerConsumerAttribution = { kind: 'warmup' }
const VIEWER: BrokerConsumerAttribution = { kind: 'webrtc-browser' }

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

class Tap {
  readonly packets: SoundPacket[] = []
  readonly presences: SoundPresence[] = []
  onPacket = (packet: SoundPacket): void => void this.packets.push(packet)
  onPresence = (presence: SoundPresence): void => void this.presences.push(presence)
  onEnded = (): void => {}
}

function rtp(payload: readonly number[], type = 0): Buffer {
  return Buffer.from([0x80, type, 0, 1, 0, 0, 0, 160, 0, 0, 0, 1, ...payload])
}

async function serve(restreamer: RtspRestreamer, warmUp?: BrokerWarmUp): Promise<string> {
  const server = new RtspListenServer()
  server.registerRestreamer('token', restreamer, warmUp, 'token')
  await server.start(0, '127.0.0.1')
  cleanups.push(() => server.stop())
  return `rtsp://127.0.0.1:${String(server.getPort())}/token`
}

function apiAnswering(url: string): RelayOwnerApi {
  return {
    streamBroker: {
      listAllProfileSlots: {
        query: async () => [
          {
            deviceId: 104,
            profile: 'low',
            brokerId: '104/low',
            sourceCamStreamId: 'sub',
            status: 'streaming',
          },
        ],
      },
      getStreamWithCodec: {
        mutate: async () => ({
          url,
          videoCodec: 'H264',
          audioCodec: 'none',
          resolution: { width: 640, height: 360 },
          transcoded: false,
          encoder: 'copy',
          pipelineKey: 'pk',
        }),
      },
      releaseStreamWithCodec: { mutate: async () => ({ released: true, refcount: 0 }) },
    },
  }
}

const purposes = (restreamer: RtspRestreamer): readonly (string | undefined)[] =>
  restreamer
    .listSessionInfos()
    .filter((session) => session.playing)
    .map((session) => session.attribution.media)
    .toSorted()

interface Chain {
  readonly camera: RtspRestreamer
  readonly owner: StreamBroker
  /** How often a dial from here asked the owner to open the camera. */
  readonly opened: () => number
  /** The relay of this node, before anybody attached. */
  readonly relay: IStreamBrokerWithSourceProvider
}

/** `watched`: the owner's camera is already open for somebody over there. */
async function relayed(sound: readonly string[], watched = true): Promise<Chain> {
  const camera = new RtspRestreamer('camera')
  camera.setCameraSdp(`${[...VIDEO, ...sound].join('\r\n')}\r\n`, 'h264', null)
  const owner = new StreamBroker('104/low', specLogger())
  if (watched) owner.onVideoRtp(() => {}, KEEPS_WARM)
  const source = { type: 'rtsp', url: await serve(camera), videoCodec: 'h264' } as const
  owner.setSourceProvider(() => source)
  await owner.start(source)
  cleanups.push(() => owner.stop())
  if (watched) await vi.waitFor(() => expect(purposes(camera)).toEqual(['both']))
  const opens = vi.fn(() => owner.onVideoRtp(() => {}, KEEPS_WARM))
  const adapter = new RemoteEncodedSourceBroker({
    api: apiAnswering(`${await serve(owner.getRtspRestreamer(), opens)}/muted`),
    logger: specLogger(),
    deviceId: 104,
    streamId: 'sub',
    ownerNodeId: 'other-node',
    reachableHost: '127.0.0.1',
    createBroker: (deps) => new StreamBroker(deps.brokerId, deps.logger, null),
  })
  cleanups.push(() => adapter.dispose())
  return { camera, owner, opened: () => opens.mock.calls.length, relay: await adapter.getBroker() }
}

function shows(camera: RtspRestreamer): void {
  for (const picture of cameraPictures(UNSTATED).slice(0, 1)) {
    for (const packet of picture.packets) camera.pushRtpPassthrough(packet, true, false)
  }
}

describe('a camera of another node', () => {
  it('is known to have sound before anybody asks, and carries none until then', async () => {
    const { camera, owner, relay } = await relayed(G711)
    await vi.waitFor(() => expect(relay.soundPresence).toBe('available'))
    relay.attachFromCurrentGop(new RecordingConsumer(), VIEWER)
    await vi.waitFor(() => expect(purposes(owner.getRtspRestreamer())).toEqual(['video']))
    shows(camera)
    camera.pushAudioRtpPassthrough(rtp([1, 2]))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(purposes(owner.getRtspRestreamer())).toEqual(['video'])
    expect(relay.soundPresence).toBe('available')
  })

  it('gives its sound while somebody listens, and lets go after the last one', async () => {
    const { camera, owner, relay } = await relayed(G711)
    // In the middle of a GOP: the sound waits for no keyframe.
    shows(camera)
    const tap = new Tap()
    const listening = relay.tapSound(tap)
    await vi.waitFor(() => expect(purposes(owner.getRtspRestreamer())).toEqual(['audio', 'video']))
    camera.pushAudioRtpPassthrough(rtp([1, 2, 3]))
    await vi.waitFor(() => expect(tap.packets).toHaveLength(1))
    expect(tap.packets[0]).toMatchObject({ kind: 'pcm', input: { encoding: 'mulaw' } })
    expect([...(tap.packets[0]?.data ?? [])]).toEqual([1, 2, 3])
    // The sound opens nothing over there: the pictures of this relay do.
    expect(owner.getRtspRestreamer().getLiveIntentSessionCount()).toBe(1)
    relay.attachFromCurrentGop(new RecordingConsumer(), VIEWER)
    listening.close()
    await vi.waitFor(() => expect(purposes(owner.getRtspRestreamer())).toEqual(['video']))
  })

  it('forwards AAC as the camera sends it', async () => {
    const { camera, owner, relay } = await relayed(AAC)
    const tap = new Tap()
    relay.tapSound(tap)
    await vi.waitFor(() => expect(purposes(owner.getRtspRestreamer())).toEqual(['audio', 'video']))
    shows(camera)
    camera.pushAudioRtpPassthrough(rtp([0, 16, 0, 24, 9, 8, 7], 97))
    await vi.waitFor(() => expect(tap.packets).toHaveLength(1))
    expect(tap.packets[0]).toMatchObject({ kind: 'aac', config: { sampleRate: 16_000 } })
    expect([...(tap.packets[0]?.data ?? [])]).toEqual([9, 8, 7])
  })

  it('gives its sound to a WebRTC session too', async () => {
    const { camera, owner, relay } = await relayed(G711)
    const packets: EncodedPacket[] = []
    relay.onEncodedData((packet) => void packets.push(packet), VIEWER)
    await vi.waitFor(() => expect(purposes(owner.getRtspRestreamer())).toEqual(['audio', 'video']))
    expect(relay.getStats().audio?.codec).toBe('PCMU')
    shows(camera)
    camera.pushAudioRtpPassthrough(rtp([4, 5, 6]))
    await vi.waitFor(() => expect(packets.some((packet) => packet.type === 'audio')).toBe(true))
    const heard = packets.find((packet) => packet.type === 'audio')
    expect(heard?.codec).toBe('pcmu')
    expect([...(heard?.data ?? [])]).toEqual([4, 5, 6])
  })

  it('has none while the operator muted it on its own node', async () => {
    const { owner, relay } = await relayed(G711)
    const tap = new Tap()
    relay.tapSound(tap)
    await vi.waitFor(() => expect(purposes(owner.getRtspRestreamer())).toEqual(['audio', 'video']))
    owner.setAudioMuted(true)
    await vi.waitFor(() => expect(tap.presences.at(-1)).toBe('no-track'), { timeout: 8_000 })
    expect(purposes(owner.getRtspRestreamer())).toEqual(['video'])
  }, 12_000)

  it('is not opened by a relay that only asks what sound it has', async () => {
    const { camera, owner, opened, relay } = await relayed(G711, false)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(opened()).toBe(0)
    expect(owner.suspended).toBe(true)
    expect(camera.getSessionCount()).toBe(0)
    expect(relay.soundPresence).toBe('unknown')
    // The first viewer opens it, and the sound is known as soon as the pictures are.
    relay.attachFromCurrentGop(new RecordingConsumer(), VIEWER)
    await vi.waitFor(() => expect(relay.soundPresence).toBe('available'), { timeout: 3_000 })
  })
})

describe('the connection for the sound', () => {
  function legTo(url: string): {
    readonly leg: RelaySoundLeg
    readonly tracks: (SdpAudioTrack | null)[]
    readonly logger: ReturnType<typeof specLogger>
  } {
    const tracks: (SdpAudioTrack | null)[] = []
    const logger = specLogger()
    const leg = new RelaySoundLeg({
      url,
      deviceId: 104,
      logger,
      packetAllocator: copyOwned,
      onTrack: (track) => void tracks.push(track),
      onRtp: () => {},
    })
    cleanups.push(() => leg.close())
    return { leg, tracks, logger }
  }

  it('says once why an owner that does not know it refuses, and asks again', async () => {
    let asked = 0
    const server = net.createServer((socket) => {
      asked += 1
      socket.on('error', () => {})
      socket.once('data', () => socket.end('RTSP/1.0 404 Not Found\r\nCSeq: 1\r\n\r\n'))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { leg, tracks, logger } = legTo(
      `rtsp://127.0.0.1:${String(address.port)}/token/sound-relay`,
    )
    const said = (): readonly unknown[] =>
      vi
        .mocked(logger.info)
        .mock.calls.filter((call) => call[0] === 'no sound from the node that owns this camera')
        .map((call) => call[1])
    const settled = async (count: number): Promise<void> => {
      while (tracks.length < count) await new Promise((resolve) => setImmediate(resolve))
    }
    leg.want(true)
    await settled(1)
    vi.advanceTimersByTime(5_000)
    await settled(2)
    expect(asked).toBe(2)
    expect(tracks).toEqual([null, null])
    expect(said()).toHaveLength(1)
    expect(said()[0]).toMatchObject({
      tags: { deviceId: 104 },
      meta: { reason: expect.stringContaining('update that node') },
    })
    // Nobody wants it any more: nothing asks.
    leg.want(false)
    vi.advanceTimersByTime(60_000)
    for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve))
    expect(asked).toBe(2)
  })

  it('finds the sound that the operator switched on again', async () => {
    const owner = new RtspRestreamer('owner')
    owner.setCameraSdp(`${[...VIDEO, ...G711].join('\r\n')}\r\n`, 'h264', null)
    owner.setAudioMuted(true)
    const url = `${await serve(owner)}/sound-relay`
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { leg, tracks } = legTo(url)
    const settled = async (count: number): Promise<void> => {
      while (tracks.length < count) await new Promise((resolve) => setImmediate(resolve))
    }
    leg.want(true)
    await settled(1)
    expect(tracks).toEqual([null])
    owner.setAudioMuted(false)
    vi.advanceTimersByTime(15_000)
    await settled(2)
    expect(tracks[1]?.codec.toUpperCase()).toBe('PCMU')
  })
})
