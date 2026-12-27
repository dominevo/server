/**
 * One table for a live view, whichever transport carries it (planning#1368, D1293): the same camera
 * and the same device get the same stream, converted or not, and a conversion is asked for with the
 * same request, so that a viewer on each transport shares one child.
 */
import type {
  BrokerConsumerAttribution,
  CamProfile,
  EgressTranscodeRequest,
  EncodedPacket,
  EncodeProfile,
  IStreamBroker,
} from '@dominevo/types'
import { egressTranscodeSharingKey } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { viewEncodeProfile } from '../encode-profile-resolver.js'
import {
  DEVICE,
  FakeBroker,
  FakeConversions,
  fakeSources,
  H265,
  h264,
  type Stream,
  stringOf,
} from '../media-socket/__tests__/fixtures/fake-sources.js'
import { createLiveOpener } from '../media-socket/live-opener.js'
import {
  BrokerWebrtcServer,
  reduceProfileForTranscodeDown,
} from '../webrtc/broker-webrtc-server.js'
import type { AdaptiveSessionOptions } from '../webrtc/session.js'
import type { TranscodeEgressLeg } from '../webrtc/transcode-egress-leg.js'
import { specLogger } from './fixtures/gop-stream.js'

const captured: AdaptiveSessionOptions[] = []

vi.mock('../webrtc/session.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../webrtc/session.js')>()
  class RecordedSession extends actual.AdaptiveSession {
    constructor(options: AdaptiveSessionOptions) {
      super(options)
      captured.push(options)
    }
    override async handleOffer(): Promise<{ sdp: string; type: 'answer' }> {
      return { sdp: 'v=0\r\n', type: 'answer' }
    }
  }
  return { ...actual, AdaptiveSession: RecordedSession }
})

const { resolveVideoTranscode } = await import('../webrtc/session.js')

const MAIN_4K = h264('4d0033')
const SUB = h264('4d001e')
const HIGH_AT_3_1 = 'avc1.64001f'
const BASELINE = 'avc1.42e01f'
/** The size the camera says it has, and so the size of a conversion. */
const PROBED = viewEncodeProfile({
  video: { codec: 'h265', width: 3840, height: 2160 },
  audio: 'passthrough',
})

/** The part of a broker that the WebRTC server reads, over the same pictures the socket attaches to. */
class WebrtcBroker extends FakeBroker {
  viewed = 0
  /** Held to find out what the stream is. */
  warmups = 0
  /** Says what it is only once it is dialled. */
  cold = false
  constructor(
    stream: Stream,
    private readonly known: boolean,
  ) {
    super(stream, known)
  }
  asStreamBroker(): IStreamBroker {
    const none = () => () => {}
    const part = {
      getStats: () => ({
        codec: this.cold ? undefined : this.stream.codec,
        status: 'streaming',
      }),
      getPreBuffer: () => [],
      getRtpPreBuffer: () => [],
      getSdpParameterSets: () => (this.known ? [this.stream.set] : null),
      onSdpParameterSets: (told: (sets: readonly Buffer[]) => void) => {
        if (this.cold) {
          queueMicrotask(() => {
            this.cold = false
            told([this.stream.set])
          })
        }
        return () => {}
      },
      onEncodedData: (_: (packet: EncodedPacket) => void, by?: BrokerConsumerAttribution) => {
        if (by?.kind !== 'warmup') {
          this.viewed += 1
          return () => {}
        }
        this.warmups += 1
        return () => (this.warmups -= 1)
      },
      onVideoRtp: none,
      onSourceRestart: none,
      updateConsumerAttributionBySession: () => true,
      getSourceType: () => 'rtsp',
      isRtpSource: () => false,
    }
    return part as unknown as IStreamBroker // test boundary: only what the setup of a session reads
  }
}

/** An offer as a client with these decoders sends it. */
function offerOf(yes: readonly string[]): string {
  const lines = yes.flatMap((codec, index) => {
    const type = String(96 + index)
    return codec.startsWith('hvc1')
      ? [`a=rtpmap:${type} H265/90000`]
      : [
          `a=rtpmap:${type} H264/90000`,
          `a=fmtp:${type} packetization-mode=1;profile-level-id=${codec.slice('avc1.'.length)}`,
        ]
  })
  return ['v=0', 'm=video 9 UDP/TLS/RTP/SAVPF 96', ...lines, ''].join('\r\n')
}

interface Camera {
  readonly high: Stream
  readonly low?: Stream
  /** `false`: nothing was heard of the stream asked for yet. */
  readonly known?: boolean
  /** The lower stream is not dialled yet, and its pictures are not on this node. */
  readonly lowAway?: boolean
}

interface Outcome {
  readonly stream: CamProfile
  /** The sharing key of the conversion asked for. */
  readonly conversion: string | null
}

let server: BrokerWebrtcServer
let conversions: RecordingConversions

/** Writes down what WebRTC acquires, and gives a leg nothing comes from. */
class RecordingConversions extends FakeConversions {
  readonly acquired: EgressTranscodeRequest[] = []
  readonly brokers = new Map<string, FakeBroker>()
  override acquire: FakeConversions['acquire'] = async (request) => {
    this.acquired.push(request)
    const camStreamId = `egress:${String(this.acquired.length)}`
    const converted = new WebrtcBroker(this.output, true)
    server.registerBroker(`${DEVICE}/${camStreamId}`, converted.asStreamBroker())
    return {
      url: '',
      pipelineKey: egressTranscodeSharingKey(request),
      videoCodec: 'H264',
      resolution: { width: 1, height: 1 },
      transcoded: true,
      camStreamId,
      encoder: 'libx264',
      decodeHwAccel: null,
    }
  }
  override release: FakeConversions['release'] = async () => {}
  override brokerOf(brokerId: string): FakeBroker | undefined {
    return this.brokers.get(brokerId)
  }
}

function register(camera: Camera): Readonly<Partial<Record<CamProfile, WebrtcBroker>>> {
  const high = new WebrtcBroker(camera.high, camera.known ?? true)
  const low = camera.low === undefined ? undefined : new WebrtcBroker(camera.low, true)
  const all = { high, ...(low === undefined ? {} : { low }) }
  for (const [profile, broker] of Object.entries(all)) {
    server.registerBroker(`${DEVICE}/cam-${profile}`, broker.asStreamBroker())
    if (profile === 'low' && camera.lowAway === true) broker.cold = true
    else conversions.brokers.set(`${DEVICE}/cam-${profile}`, broker)
  }
  return all
}

/** What the WebRTC view of the high quality gets, and the leg of its conversion. */
async function overWebrtc(
  camera: Camera,
  yes: readonly string[],
  kind: BrokerConsumerAttribution['kind'] = 'webrtc-browser',
  wanted: EncodeProfile = PROBED,
): Promise<Outcome & { readonly leg: TranscodeEgressLeg | null; readonly low?: WebrtcBroker }> {
  const brokers = register(camera)
  await server.handleOffer(
    `${DEVICE}/cam-high`,
    offerOf(yes),
    {},
    { transcodeProfile: wanted, consumerAttribution: { kind } },
  )
  const session = captured.at(-1)
  if (session === undefined) throw new Error('no session')
  const { sourceCodec = 'H264', transcodeToBaseline = false, transcodeProfile } = session
  const takesH265 = yes.some((codec) => codec.startsWith('hvc1'))
  const negotiatedCodec = sourceCodec === 'H265' && takesH265 ? 'H265' : 'H264'
  const converts = resolveVideoTranscode({ sourceCodec, negotiatedCodec, transcodeToBaseline })
  const stream = (brokers.low?.viewed ?? 0) > 0 ? 'low' : 'high'
  if (!converts) return { stream, conversion: null, leg: null }
  if (transcodeProfile === undefined) throw new Error('no profile')
  const leg = await session.acquireTranscodeEgress?.({
    profile: transcodeProfile,
    sessionId: 'webrtc-session',
  })
  const asked = conversions.acquired[0]
  const conversion = asked === undefined ? null : egressTranscodeSharingKey(asked)
  return { stream, conversion, leg: leg ?? null, low: brokers.low }
}

/** What the socket gives for the same: in the end, when a conversion has started. */
async function overTheSocket(
  camera: Camera,
  yes: readonly string[],
  no: readonly string[],
): Promise<Outcome> {
  const brokers = {
    high: new FakeBroker(camera.high, camera.known ?? true),
    ...(camera.low === undefined ? {} : { low: new FakeBroker(camera.low) }),
  }
  const sources = fakeSources(brokers)
  const opener = createLiveOpener({
    sources,
    logger: specLogger(),
    attribution: { kind: 'ws-live', sessionId: 'socket' },
  })
  const opening = opener.open(
    {
      t: 'open',
      stream: 1,
      camera: DEVICE,
      start: { kind: 'live', intent: 'play' },
      profile: 'high',
      accept: { yes: [...yes], no: [...no] },
      audio: false,
      talk: false,
    },
    () => {},
    new AbortController().signal,
  )
  await vi.advanceTimersByTimeAsync(3_000)
  const [asked] = sources.conversions.started
  sources.conversions.arrive()
  const opened = await opening
  if (!opened.ok) throw new Error(`refused: ${opened.refusal.reason}`)
  const later = await opened.later?.full(new AbortController().signal)
  const { served, codecPath } = later?.served ?? opened.opened
  if (served !== 'high' && served !== 'low') throw new Error(`served ${String(served)}`)
  if (codecPath !== 'converted') return { stream: served, conversion: null }
  return {
    stream: served,
    conversion: asked === undefined ? null : egressTranscodeSharingKey(asked),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  captured.length = 0
  conversions = new RecordingConversions()
  server = new BrokerWebrtcServer({ logger: specLogger() })
  server.setProfileTierResolver((id) =>
    id.endsWith('/cam-high') ? 'high' : id.endsWith('/cam-low') ? 'low' : null,
  )
  server.setViewConversions(conversions)
})
afterEach(async () => {
  vi.useRealTimers()
  await server.stop()
})

type Row = readonly [
  name: string,
  camera: Camera,
  yes: readonly string[],
  no: readonly string[],
  expected: { readonly stream: CamProfile; readonly converted: boolean },
]

const hevc = stringOf(H265)
const main4k = stringOf(MAIN_4K)
const sub = stringOf(SUB)

const TABLE: readonly Row[] = [
  [
    'H.265, taken',
    { high: H265, low: SUB },
    [hevc, HIGH_AT_3_1],
    [],
    { stream: 'high', converted: false },
  ],
  [
    'H.265, not taken: converted, though a lower H.264 stream fits',
    { high: H265, low: SUB },
    [sub, HIGH_AT_3_1],
    [hevc],
    { stream: 'high', converted: true },
  ],
  [
    'H.264, taken',
    { high: MAIN_4K, low: SUB },
    [main4k, HIGH_AT_3_1],
    [],
    { stream: 'high', converted: false },
  ],
  [
    'H.264 of a profile nobody knows yet',
    { high: MAIN_4K, low: SUB, known: false },
    [BASELINE],
    [],
    { stream: 'high', converted: false },
  ],
  [
    'H.264, the profile at a lower level only: the lower stream',
    { high: MAIN_4K, low: SUB },
    [HIGH_AT_3_1, 'avc1.64001e', BASELINE],
    [main4k],
    { stream: 'low', converted: false },
  ],
  [
    'the same without a lower stream: converted',
    { high: MAIN_4K },
    [HIGH_AT_3_1, BASELINE],
    [main4k],
    { stream: 'high', converted: true },
  ],
  [
    'the same with a lower stream that does not fit either: converted',
    { high: MAIN_4K, low: h264('4d0028') },
    [HIGH_AT_3_1, BASELINE],
    [main4k, 'avc1.4d0028'],
    { stream: 'high', converted: true },
  ],
  [
    'H.264 Main for a device with Baseline only: converted, though a lower stream fits',
    { high: MAIN_4K, low: h264('42e01e') },
    [BASELINE, 'avc1.42e01e'],
    [main4k],
    { stream: 'high', converted: true },
  ],
]

describe('the same table on both transports', () => {
  it.each(TABLE)('%s', async (_name, camera, yes, no, expected) => {
    // A socket is asked about the exact string; an offer states levels and says the same of the lower one.
    const known = camera.low !== undefined && expected.stream === 'low' ? [...yes, sub] : yes
    const [webrtc, socket] = [await overWebrtc(camera, yes), await overTheSocket(camera, known, no)]
    expect({ stream: webrtc.stream, converted: webrtc.conversion !== null }).toEqual(expected)
    expect({ stream: socket.stream, conversion: socket.conversion }).toEqual({
      stream: webrtc.stream,
      conversion: webrtc.conversion,
    })
  })
})

describe('the WebRTC view while detection is slow', () => {
  const videoOf = (index: number) => conversions.acquired[index]?.encode.video
  const FULL = { width: 3840, height: 2160 }
  const SMALL = { width: 640, height: 360, bitrateKbps: 400 }

  it('starts with the lower stream it takes, and gets the full conversion by itself', async () => {
    conversions.brakeOn = true
    const { leg } = await overWebrtc({ high: H265, low: SUB }, [HIGH_AT_3_1])
    expect(conversions.acquired).toEqual([])
    expect(conversions.reduced).toEqual(['lower-stream'])
    const packets: EncodedPacket[] = []
    leg?.attachVideo((packet) => packets.push(packet))
    expect(packets.map(({ keyframe }) => keyframe)).toEqual([true])
    conversions.brakeGoesOff()
    await vi.advanceTimersByTimeAsync(0)
    expect(videoOf(0)).toMatchObject(FULL)
    await leg?.release()
  })

  it('without one starts at 360 lines', async () => {
    conversions.brakeOn = true
    const { leg } = await overWebrtc({ high: H265 }, [HIGH_AT_3_1])
    expect(videoOf(0)).toMatchObject(SMALL)
    expect(conversions.reduced).toEqual(['small-conversion'])
    leg?.attachVideo(() => {})
    conversions.brakeGoesOff()
    await vi.advanceTimersByTimeAsync(0)
    expect(videoOf(1)).toMatchObject(FULL)
    await leg?.release()
  })

  it('lets go of a lower stream whose pictures are not on this node', async () => {
    conversions.brakeOn = true
    const { leg, low } = await overWebrtc({ high: H265, low: SUB, lowAway: true }, [HIGH_AT_3_1])
    expect(low?.cold).toBe(false)
    expect(low?.warmups).toBe(0)
    expect(conversions.reduced).toEqual(['small-conversion'])
    expect(videoOf(0)).toMatchObject(SMALL)
    await leg?.release()
  })

  it.each([
    [
      'a camera that is that small',
      viewEncodeProfile({
        video: { codec: 'h265', width: 640, height: 360 },
        audio: 'passthrough',
      }),
    ],
    ['a view that asks for the smallest picture', reduceProfileForTranscodeDown(PROBED)],
  ])('%s is not reduced', async (_what, wanted) => {
    conversions.brakeOn = true
    await overWebrtc({ high: H265, low: SUB }, [HIGH_AT_3_1], 'webrtc-browser', wanted)
    expect(videoOf(0)).toMatchObject(wanted.video)
    expect(conversions.reduced).toEqual([])
  })

  it.each(['alexa', 'homekit'] as const)('an export to %s is not touched', async (kind) => {
    conversions.brakeOn = true
    await overWebrtc({ high: H265, low: SUB }, [HIGH_AT_3_1], kind)
    expect(videoOf(0)).toMatchObject(FULL)
    expect(conversions.reduced).toEqual([])
  })
})
