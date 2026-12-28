/**
 * The conversions of live pictures on the real broker (D1293): the published pictures are found and
 * attached from their current GOP, both transports share one child, and it goes with the last viewer.
 * Only ffmpeg, the RTSP server and the API of the hub are stand-ins.
 */
import type { AddonApi, CamStreamDescriptor, EncodedPacket } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { linesOf } from '../media-session/__tests__/fixtures/session-rig.js'
import { stringOf } from '../media-socket/__tests__/fixtures/fake-sources.js'
import { convertedPictures, viewRequestsOf } from '../media-socket/converted-pictures.js'
import { createLiveOpener } from '../media-socket/live-opener.js'
import { BRAKE_READ_EVERY_MS } from '../stream-broker/detection-brake.js'
import type { EgressChild, EgressChildSpec } from '../stream-broker/egress-transcode-manager.js'
import { StreamBrokerManager } from '../stream-broker/stream-broker-manager.js'
import { BrokerWebrtcServer } from '../webrtc/broker-webrtc-server.js'
import { buildTranscodeEgressRequest } from '../webrtc/transcode-egress-leg.js'
import { cameraPictures, RecordingConsumer, specLogger, UNSTATED } from './fixtures/gop-stream.js'

const DEVICE = 7
const HIGH = 'native:main'
/** Past the grace in which a released child waits for the next viewer. */
const RELEASED_MS = 30_000

const CATALOG: readonly CamStreamDescriptor[] = [
  {
    camStreamId: HIGH,
    kind: 'pull-rtsp',
    url: 'rtsp://camera/main',
    codec: 'h265',
    resolution: { width: 2560, height: 1440 },
  },
]
const PICTURES = cameraPictures(UNSTATED)

/** What stands for ffmpeg: the pictures the spec pushes, and whether it was stopped. */
interface Child {
  readonly spec: EgressChildSpec
  stopped: boolean
}

/** Detection of one camera, whose counters the clock moves on. Slower than usual, it loses frames too. */
class Detection {
  ms = 50
  reads = 0
  private answered = 0
  private answeredMs = 0
  private superseded = 0

  read() {
    this.reads += 1
    const lost = this.ms > 50 ? 5 : 0
    this.answered += 40 - lost
    this.answeredMs += (40 - lost) * this.ms
    this.superseded += lost
    const inference = {
      ...{ answered: this.answered, answeredMs: this.answeredMs },
      ...{ unanswered: 0, shed: 0, superseded: this.superseded },
    }
    return [{ deviceId: DEVICE, phase: 'active', inference }]
  }
}

describe('live conversions on the broker', () => {
  let manager: StreamBrokerManager
  let children: Child[]
  let detection: Detection
  let logger: ReturnType<typeof specLogger>
  /** Resolves when ffmpeg gives its first picture. */
  let begun: Promise<void>

  beforeEach(async () => {
    vi.useFakeTimers()
    children = []
    detection = new Detection()
    logger = specLogger()
    begun = Promise.resolve()
    manager = new StreamBrokerManager(logger)
    const entry = (brokerId: string) => ({ brokerId, url: `rtsp://hub/${brokerId}`, enabled: true })
    Object.assign(manager, {
      rtspProvider: {
        getEntry: entry,
        getInternalEntry: entry,
        setEnabled: vi.fn(),
        isEnabled: () => true,
        getAllEntries: () => [],
        getRtspPort: () => 8554,
        persistTokens: vi.fn(),
      },
      rtspServer: {
        registerRestreamer: vi.fn(),
        unregisterRestreamer: vi.fn(),
        stop: vi.fn(async () => {}),
        getPort: () => 8554,
      },
    })
    const listed = [{ id: DEVICE, type: 'camera', isCamera: true, disabled: false }]
    const api = {
      deviceManager: { listAll: { query: async () => listed } },
      streamCatalog: { getCatalog: { query: async () => CATALOG } },
      pipelineRunner: { getAllCameraMetrics: { query: async () => detection.read() } },
    }
    manager.setApiAccess(api as unknown as AddonApi)
    manager.setEgressChildFactory((spec): EgressChild => {
      const child: Child = { spec, stopped: false }
      children.push(child)
      return {
        start: async () => {
          await begun
          return spec.consumerUrl
        },
        stop: async () => {
          child.stopped = true
        },
        decodeHwAccel: () => null,
      }
    })
    await manager.reconcileDeviceCatalog(DEVICE)
  })
  afterEach(async () => {
    const ended = manager.destroyAll()
    await vi.advanceTimersByTimeAsync(RELEASED_MS)
    await ended
    vi.useRealTimers()
  })

  const conversions = () => manager.mediaLiveSources().conversions
  const socketRequests = () =>
    viewRequestsOf(manager.mediaLiveSources(), {
      deviceId: DEVICE,
      camStreamId: HIGH,
      viewer: 'connection',
    })
  const webrtcRequest = () =>
    buildTranscodeEgressRequest({
      deviceId: DEVICE,
      camStreamId: HIGH,
      profile: manager.mediaLiveSources().viewProfile(DEVICE, HIGH),
      sessionId: 'webrtc-session',
    })
  const push = (child: Child | undefined, from: number, to: number): void => {
    PICTURES.slice(from, to).forEach(({ annexB, keyframe }, i) => {
      const at = (from + i) * 40
      const packet: EncodedPacket = {
        ...{ type: 'video', data: annexB, pts: at, dts: at, keyframe, codec: 'h264' },
      }
      child?.spec.pushSink?.push(packet)
    })
  }

  it('gives the pictures of the current GOP to whoever joins, from its keyframe', async () => {
    const { full } = socketRequests()
    const running = await conversions().open(full)
    push(children[0], 0, 6)
    const consumer = new RecordingConsumer()
    convertedPictures(running, { kind: 'ws-live' }).attach(consumer)
    push(children[0], 6, 9)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(consumer.starts[0]).toMatchObject({ source: 'current-gop', codec: 'h264' })
    expect(consumer.units[0]?.keyframe).toBe(true)
    expect(consumer.units[0]?.data.equals(PICTURES[0]?.annexB ?? Buffer.alloc(0))).toBe(true)
    expect(consumer.units.length).toBeGreaterThanOrEqual(8)
  })

  it('one child for a viewer of each transport; it goes when both are gone', async () => {
    const socket = await conversions().open(socketRequests().full)
    const webrtc = await conversions().acquire(webrtcRequest())
    expect(children).toHaveLength(1)
    const attached = convertedPictures(socket, { kind: 'ws-live' }).attach(new RecordingConsumer())
    attached.close()
    await vi.advanceTimersByTimeAsync(RELEASED_MS)
    expect(children[0]?.stopped).toBe(false)
    await conversions().release({ pipelineKey: webrtc.pipelineKey })
    await vi.advanceTimersByTimeAsync(RELEASED_MS)
    expect(children[0]?.stopped).toBe(true)
  })

  it('released twice counts once: the other viewer keeps its picture', async () => {
    const first = await conversions().open(socketRequests().full)
    await conversions().open(socketRequests().full)
    first.release()
    first.release()
    await vi.advanceTimersByTimeAsync(RELEASED_MS)
    expect(children[0]?.stopped).toBe(false)
  })

  describe('while detection is slow', () => {
    /** Readings: enough to know what is normal, to be slow, and to be calm again. */
    const QUIET = 6
    const SLOW = 4
    const CALM = 20
    const readings = (count: number) => vi.advanceTimersByTimeAsync(count * BRAKE_READ_EVERY_MS)

    it('holds what would start, not what runs, and lets the full one come afterwards', async () => {
      // Whoever gets the conversions gets them with a brake that watches.
      conversions()
      await readings(QUIET)
      await conversions().open(socketRequests().small)
      expect(conversions().startsReduced(socketRequests().full)).toBe(false)
      detection.ms = 90
      await readings(SLOW)
      expect(conversions().startsReduced(socketRequests().small)).toBe(false)
      expect(conversions().isRunning(socketRequests().small)).toBe(true)
      expect(conversions().startsReduced(socketRequests().full)).toBe(true)

      let full: boolean | null = null
      void conversions()
        .untilFull(new AbortController().signal)
        .then((may) => (full = may))
      await readings(1)
      expect(full).toBeNull()
      detection.ms = 50
      await readings(CALM)
      expect(full).toBe(true)
      expect(conversions().startsReduced(socketRequests().full)).toBe(false)
    })

    it('the WebRTC server gets its conversions, and from then on detection is read', async () => {
      const server = new BrokerWebrtcServer({ logger })
      const given = vi.spyOn(server, 'setViewConversions')
      manager.setWebrtcServer(server)
      expect(given).toHaveBeenCalledOnce()
      await readings(2)
      expect(detection.reads).toBe(3)
      await server.stop()
    })

    it('one that is starting is joined; one line for each start that is reduced', async () => {
      conversions()
      await readings(QUIET)
      await conversions().open(socketRequests().small)
      detection.ms = 90
      await readings(SLOW)
      expect(conversions().startsReduced(socketRequests().full)).toBe(true)
      let begins = (): void => {}
      begun = new Promise((resolve) => (begins = resolve))
      const starting = conversions().open(socketRequests().full)
      await vi.advanceTimersByTimeAsync(0)
      expect(conversions().isRunning(socketRequests().full)).toBe(false)
      expect(conversions().startsReduced(socketRequests().full)).toBe(false)
      conversions().startedReduced(socketRequests().full, 'lower-stream')
      expect(
        linesOf(logger, 'live conversion starts reduced: detection is slower than normal'),
      ).toMatchObject([{ deviceId: DEVICE }])
      begins()
      await starting
    })

    it('the end of the broker ends the wait, and detection is not read any more', async () => {
      conversions()
      await readings(QUIET)
      await conversions().open(socketRequests().small)
      detection.ms = 90
      await readings(SLOW)
      const waits = conversions().untilFull(new AbortController().signal)
      const ended = manager.destroyAll()
      await vi.advanceTimersByTimeAsync(RELEASED_MS)
      await ended
      expect(await waits).toBe(false)
      const { reads } = detection
      await readings(3)
      expect(detection.reads).toBe(reads)
    })
  })

  it('an opening that is given up while the conversion starts leaves no child', async () => {
    const sources = manager.mediaLiveSources()
    const opener = createLiveOpener({
      sources: { ...sources, admit: async () => ({ admit: true }) },
      logger: specLogger(),
      attribution: { kind: 'ws-live', sessionId: 'connection' },
    })
    const lost = new AbortController()
    const refusedString = stringOf({
      codec: 'h265',
      set: Buffer.from('4201010160000003009000000300000300789a', 'hex'),
    })
    const opening = opener.open(
      {
        ...{ t: 'open', stream: 1, camera: DEVICE, profile: 'high', audio: false, talk: false },
        start: { kind: 'live', intent: 'play' },
        accept: { yes: [], no: [refusedString] },
      },
      () => {},
      lost.signal,
    )
    await vi.advanceTimersByTimeAsync(3_000)
    expect(children).toHaveLength(1)
    lost.abort()
    await vi.advanceTimersByTimeAsync(3_000)
    const answer = await opening
    if (answer.ok) answer.release()
    await vi.advanceTimersByTimeAsync(RELEASED_MS)
    expect(children[0]?.stopped).toBe(true)
  })
})
