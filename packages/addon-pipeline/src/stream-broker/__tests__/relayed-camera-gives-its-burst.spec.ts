/**
 * A camera that lives on another node also gives its burst (planning#1368).
 *
 * The whole chain is real: a camera's RTSP server, the owner node's broker that dials it, the
 * owner's restream, and the relay this node builds with `RemoteEncodedSourceBroker` over a real
 * socket. Only the capability call that returns the restream URL is answered by hand.
 */
import type { AddonApi, BrokerConsumerAttribution } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RtspListenServer } from '../rtsp/rtsp-listen-server.js'
import { RtspRestreamer } from '../rtsp/rtsp-restreamer.js'
import { StreamBroker } from '../stream-broker/stream-broker.js'
import { RemoteEncodedSourceBroker } from '../webrtc/remote-encoded-source-broker.js'
import {
  type CameraPicture,
  cameraPictures,
  indicesOf,
  range,
  RecordingConsumer,
  specLogger,
  UNSTATED,
  UNSTATED_GOP,
} from './fixtures/gop-stream.js'

const CAMERA_SDP =
  'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=control:trackID=0\r\n'
const KEEPS_WARM: BrokerConsumerAttribution = { kind: 'warmup' }
const VIEWER: BrokerConsumerAttribution = { kind: 'webrtc-browser' }
/** 400 ms per picture: eight pictures of the GOP span 2.8 s, over every bound. */
const TICKS_PER_PICTURE = 36_000
/** The first GOP only settles the owner's own dial; the attach falls in the second. */
const ATTACH_AT = UNSTATED_GOP + 8

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

async function serve(restreamer: RtspRestreamer, token: string): Promise<string> {
  const server = new RtspListenServer()
  server.registerRestreamer(token, restreamer, undefined, token)
  await server.start(0, '127.0.0.1')
  cleanups.push(() => server.stop())
  return `rtsp://127.0.0.1:${server.getPort()}/${token}`
}

function apiAnswering(url: string): AddonApi {
  return {
    streamBroker: {
      listAllProfileSlots: {
        query: vi.fn().mockResolvedValue([
          {
            deviceId: 104,
            profile: 'low',
            brokerId: '104/low',
            sourceCamStreamId: 'sub',
            status: 'ready',
          },
        ]),
      },
      getStreamWithCodec: {
        mutate: vi.fn().mockResolvedValue({ url, videoCodec: 'H264', pipelineKey: 'pk' }),
      },
      releaseStreamWithCodec: { mutate: vi.fn().mockResolvedValue({ released: true }) },
    },
  } as unknown as AddonApi
}

it('starts a viewer here from the GOP the other node already holds', async () => {
  const pictures = cameraPictures(UNSTATED, { ticksPerPicture: TICKS_PER_PICTURE })
  const camera = new RtspRestreamer('camera')
  camera.setCameraSdp(CAMERA_SDP, 'h264', null)
  const sendFromCamera = (sent: readonly CameraPicture[]): void => {
    for (const picture of sent) {
      for (const packet of picture.packets) {
        camera.pushRtpPassthrough(packet, picture.keyframe, false)
      }
    }
  }

  const owner = new StreamBroker('104/low', specLogger())
  owner.onVideoRtp(() => {}, KEEPS_WARM)
  await owner.start({ type: 'rtsp', url: await serve(camera, 'camera'), videoCodec: 'h264' })
  // Hangs up before the camera's server stops, which waits for its clients.
  cleanups.push(() => owner.stop())
  await vi.waitFor(() => expect(camera.getSessionCount()).toBe(1))
  sendFromCamera(pictures.slice(0, ATTACH_AT))
  const held = pictures
    .slice(UNSTATED_GOP, ATTACH_AT)
    .reduce((sum, picture) => sum + picture.packets.length, 0)
  await vi.waitFor(() => expect(owner.getRtpPreBuffer()).toHaveLength(held))

  const relay = new RemoteEncodedSourceBroker({
    api: apiAnswering(`${await serve(owner.getRtspRestreamer(), 'owner')}/muted`),
    logger: specLogger(),
    deviceId: 104,
    streamId: 'sub',
    ownerNodeId: 'other-node',
    reachableHost: '127.0.0.1',
    createBroker: (deps) => new StreamBroker(deps.brokerId, deps.logger, null),
  })
  cleanups.push(() => relay.dispose())
  const consumer = new RecordingConsumer()
  ;(await relay.getBroker()).attachFromCurrentGop(consumer, VIEWER)
  await vi.waitFor(() =>
    expect(owner.getRtspRestreamer().getLiveIntentSessionCount()).toBeGreaterThan(0),
  )

  // Four more pictures of the SAME GOP: without the burst there is nothing to decode them from.
  sendFromCamera(pictures.slice(ATTACH_AT, 2 * UNSTATED_GOP))
  await vi.waitFor(() => expect(consumer.units).toHaveLength(UNSTATED_GOP), { timeout: 3_000 })
  expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, 2 * UNSTATED_GOP))
})

describe('the relay on the wire', () => {
  it('is not counted as a viewer from outside, as before', async () => {
    const { isExternalRestreamClient } = await import('../live-viewers.js')
    const facts = { playing: true, userAgent: null, remoteAddr: '192.0.2.7:5000', muted: true }
    expect(isExternalRestreamClient({ ...facts, intent: null })).toBe(false)
    expect(isExternalRestreamClient({ ...facts, intent: 'relay' })).toBe(false)
  })
})
