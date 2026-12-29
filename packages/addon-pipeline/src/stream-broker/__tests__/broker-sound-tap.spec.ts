/** The compressed sound of a broker, for the live streams of our own protocol (planning#1368). */
import type { EncodedPacket } from '@dominevo/types'
import { afterEach, expect, it, vi } from 'vitest'
import { RtspListenServer } from '../rtsp/rtsp-listen-server.js'
import { RtspRestreamer } from '../rtsp/rtsp-restreamer.js'
import type { AudioCodecCapApi } from '../stream-broker/audio-codec-proxy.js'
import type { SoundPacket, SoundPresence } from '../stream-broker/sound-tap.js'
import { StreamBroker } from '../stream-broker/stream-broker.js'
import { cameraPictures, specLogger, UNSTATED } from './fixtures/gop-stream.js'

const VIDEO = ['v=0', 'm=video 0 RTP/AVP 96', 'a=rtpmap:96 H264/90000', 'a=control:trackID=0']
const G711 = ['m=audio 0 RTP/AVP 0', 'a=rtpmap:0 PCMU/8000', 'a=control:trackID=1']
const AAC = [
  'm=audio 0 RTP/AVP 97',
  'a=rtpmap:97 MPEG4-GENERIC/16000/1',
  'a=fmtp:97 streamtype=5;mode=AAC-hbr;config=1408;sizeLength=13;indexLength=3;indexDeltaLength=3',
  'a=control:trackID=1',
]

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

class Tap {
  readonly packets: SoundPacket[] = []
  readonly presences: SoundPresence[] = []
  ended = 0
  onPacket = (packet: SoundPacket): void => void this.packets.push(packet)
  onPresence = (presence: SoundPresence): void => void this.presences.push(presence)
  onEnded = (): void => void (this.ended += 1)
}

/** A camera with this sound, dialled by a broker that nobody watches yet. */
async function dialled(
  sound: readonly string[],
  api: AudioCodecCapApi | null = null,
): Promise<{ camera: RtspRestreamer; broker: StreamBroker }> {
  const camera = new RtspRestreamer('camera')
  camera.setCameraSdp(`${[...VIDEO, ...sound].join('\r\n')}\r\n`, 'h264', null)
  const server = new RtspListenServer()
  server.registerRestreamer('camera', camera, undefined, 'camera')
  await server.start(0, '127.0.0.1')
  cleanups.push(() => server.stop())
  const broker = new StreamBroker('7/low', specLogger(), api)
  cleanups.push(() => broker.stop())
  const url = `rtsp://127.0.0.1:${String(server.getPort())}/camera`
  broker.setSourceProvider(() => ({ type: 'rtsp', url, videoCodec: 'h264' }))
  await broker.start({ type: 'rtsp', url, videoCodec: 'h264' })
  return { camera, broker }
}

const playing = (camera: RtspRestreamer): number =>
  camera.listSessionInfos().filter((session) => session.playing).length

/** The first picture lets the sessions of the camera begin. */
function shows(camera: RtspRestreamer): void {
  const [picture] = cameraPictures(UNSTATED)
  for (const packet of picture?.packets ?? []) camera.pushRtpPassthrough(packet, true, false)
}

function rtp(payload: Buffer, type = 0): Buffer {
  const header = Buffer.alloc(12)
  header.writeUInt8(0x80, 0)
  header.writeUInt8(type, 1)
  return Buffer.concat([header, payload])
}

/** RFC 3640: one or more frames in a packet, each with a 16-bit header. */
function aacRtp(...frames: readonly Buffer[]): Buffer {
  const headers = Buffer.alloc(2 + frames.length * 2)
  headers.writeUInt16BE(frames.length * 16, 0)
  frames.forEach((frame, n) => headers.writeUInt16BE(frame.byteLength << 3, 2 + n * 2))
  return rtp(Buffer.concat([headers, ...frames]), 97)
}

it('gives the bytes of G.711 as they came, and counts as somebody who wants the camera', async () => {
  const { camera, broker } = await dialled(G711)
  expect(broker.hasLiveDemand()).toBe(false)
  const tap = new Tap()
  const handle = broker.tapSound(tap)
  expect(broker.hasLiveDemand()).toBe(true)
  await vi.waitFor(() => expect(playing(camera)).toBe(1))
  shows(camera)
  camera.pushAudioRtpPassthrough(rtp(Buffer.alloc(160, 0x7f)))
  await vi.waitFor(() => expect(tap.packets).toHaveLength(1))
  expect(tap.packets[0]).toMatchObject({
    kind: 'pcm',
    data: Buffer.alloc(160, 0x7f),
    input: { encoding: 'mulaw', sampleRate: 8_000, channels: 1 },
    durationMs: 20,
  })
  expect(tap.presences.at(-1)).toBe('available')
  expect(broker.listClients().encoded.map(({ attribution }) => attribution)).toContainEqual({
    kind: 'ws-live',
    media: 'audio',
  })
  handle.close()
  expect(broker.hasLiveDemand()).toBe(false)
})

it('cuts the frames of AAC out of their packets, and holds the latest for who comes later', async () => {
  const { camera, broker } = await dialled(AAC)
  broker.onVideoRtp(() => {}, { kind: 'warmup' })
  await vi.waitFor(() => expect(playing(camera)).toBe(1))
  shows(camera)
  camera.pushAudioRtpPassthrough(aacRtp(Buffer.alloc(40, 1), Buffer.alloc(50, 2)))
  await vi.waitFor(() => {
    const tap = new Tap()
    broker.tapSound(tap).close()
    expect(tap.packets.map(({ data }) => data)).toEqual([Buffer.alloc(40, 1), Buffer.alloc(50, 2)])
  })
  const tap = new Tap()
  broker.tapSound(tap)
  const [first, second] = tap.packets
  expect(first).toMatchObject({
    kind: 'aac',
    durationMs: 64,
    config: { codecString: 'mp4a.40.2', specificConfig: Uint8Array.from([0x14, 0x08]) },
  })
  expect((second?.arrivedAtMs ?? 0) - (first?.arrivedAtMs ?? 0)).toBe(64)
})

it('knows from the answer of the camera that it has no sound', async () => {
  const { broker } = await dialled([])
  expect(broker.soundPresence).toBe('unknown')
  const told = vi.fn<(presence: SoundPresence) => void>()
  broker.watchSoundPresence(told)
  broker.onVideoRtp(() => {}, { kind: 'warmup' })
  await vi.waitFor(() => expect(told).toHaveBeenCalledWith('no-track'))
})

it('forwards the AAC of a pushed source, and the mute of the operator holds here too', async () => {
  const broker = new StreamBroker('7/low', specLogger())
  cleanups.push(() => broker.stop())
  await broker.start({ type: 'push', url: '', videoCodec: 'h264', audioCodec: 'aac' })
  broker.pushAudioInfo({
    codec: 'aac',
    sampleRate: 16_000,
    channels: 1,
    extraData: Uint8Array.from([0x14, 0x08]),
  })
  const sound = (fill: number): EncodedPacket => ({
    ...{ type: 'audio', data: Buffer.alloc(30, fill), pts: 0, dts: 0 },
    ...{ keyframe: false, codec: 'aac' },
  })
  const tap = new Tap()
  broker.tapSound(tap)
  broker.pushEncodedPacket(sound(1))
  broker.setAudioMuted(true)
  broker.pushEncodedPacket(sound(2))
  broker.setAudioMuted(false)
  broker.pushEncodedPacket(sound(3))
  expect(tap.packets.map(({ data }) => data[0])).toEqual([1, 3])
  expect(tap.presences).toEqual(['available', 'no-track', 'available'])
  broker.pushAudioInfo(null)
  expect(tap.presences.at(-1)).toBe('no-track')
  await broker.stop()
  expect(tap.ended).toBe(1)
})

it('decodes Opus only while somebody listens to it', async () => {
  const createDecodeSession = vi.fn<AudioCodecCapApi['createDecodeSession']>(async () => ({
    sessionId: 's',
    nodeId: 'n',
  }))
  const shape = { sampleRate: 16_000, channels: 1, format: 'f32le', pts: 0 } as const
  const pcm = { data: new Uint8Array(6_400), ...shape }
  const no = (): Promise<never> => Promise.reject(new Error('not used here'))
  const api: AudioCodecCapApi = {
    ...{ listSupportedCodecs: no, canHandle: no, createEncodeSession: no, flushEncode: no },
    ...{ pushPcm: no, pullEncoded: no, createDecodeSession },
    closeSession: async () => {},
    pushEncodedFrame: async () => {},
    pullPcm: async () => [pcm],
  }
  const opus = ['m=audio 0 RTP/AVP 98', 'a=rtpmap:98 opus/48000/2', 'a=control:trackID=1']
  const { camera, broker } = await dialled(opus, api)
  broker.onVideoRtp(() => {}, { kind: 'warmup' })
  await vi.waitFor(() => expect(playing(camera)).toBe(1))
  shows(camera)
  camera.pushAudioRtpPassthrough(rtp(Buffer.alloc(80, 3), 98))
  await vi.waitFor(() => expect(broker.soundPresence).toBe('available'))
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(createDecodeSession).not.toHaveBeenCalled()
  const tap = new Tap()
  broker.tapSound(tap)
  await vi.waitFor(
    () => {
      camera.pushAudioRtpPassthrough(rtp(Buffer.alloc(80, 3), 98))
      expect(tap.packets.length).toBeGreaterThan(0)
    },
    { timeout: 3_000 },
  )
  expect(tap.packets[0]).toMatchObject({
    kind: 'pcm',
    input: { encoding: 'f32le', sampleRate: 16_000, channels: 1 },
  })
})
