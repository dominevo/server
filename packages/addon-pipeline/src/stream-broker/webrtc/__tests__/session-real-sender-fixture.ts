import {
  GenericNack,
  PictureLossIndication,
  RTCRtpCodecParameters,
  RTCRtpSender,
  RtcpPayloadSpecificFeedback,
  RtcpReceiverInfo,
  RtcpRrPacket,
  RtcpTransportLayerFeedback,
  RtpHeader,
  RtpPacket,
} from 'werift'
import * as werift from 'werift'
import { NACK_HISTORY_PACKETS } from '../nack-resend-governor'
import { AdaptiveSession, bindWerift } from '../session'
import type { BrokerConsumerKind } from '@dominevo/types'
import type { AdaptiveSessionOptions } from '../session'
import type { MediaFrame } from '../types'
import type { WeriftModule } from '../werift-types'

/**
 * A real `AdaptiveSession` on werift's real `RTCRtpSender`; only the DTLS
 * transport under the sender is a recorder. A re-send is therefore whatever the
 * LIBRARY puts on the transport after a real GenericNack, not what a fake does.
 */
export interface WirePacket {
  readonly at: number
  readonly seq: number
  readonly rtpTs: number
  readonly marker: boolean
  readonly payload: Buffer
  /** The same sequence number had already been on the wire. */
  readonly resend: boolean
}

export interface LogEntry {
  readonly message: string
  readonly tags: { deviceId?: number } | undefined
  readonly meta: Record<string, unknown>
}

function isWerift(module: unknown): module is WeriftModule {
  return (
    typeof module === 'object' && module !== null && 'RtpHeader' in module && 'RtpPacket' in module
  )
}

export const KEYFRAME_BYTES = 120_000
/** Twelve FU-A packets. */
export const DELTA_BYTES = 12_500

export interface RealSenderSession {
  readonly session: AdaptiveSession
  readonly wire: WirePacket[]
  readonly audio: Array<{ readonly at: number }>
  readonly logs: LogEntry[]
  readonly frame: (keyframe: boolean) => void
  readonly writeAudio: () => void
  readonly nack: (lost: readonly number[]) => void
  readonly pli: () => void
  /** `fractionLost` in 1/256ths, as on the wire. */
  readonly receiverReport: (fractionLost: number) => void
  readonly cacheKeyframe: () => void
}

function access(type: number, bytes: number): Buffer {
  return Buffer.concat([Buffer.from([type]), Buffer.alloc(bytes, 7)])
}

function keyframeNals(): Buffer[] {
  return [Buffer.from([0x67, 1, 2, 3]), Buffer.from([0x68, 4]), access(0x65, KEYFRAME_BYTES)]
}

/** A source with nothing to say. One that ENDED would close the session. */
async function* parkedSource(): AsyncGenerator<MediaFrame, void, unknown> {
  await new Promise<never>(() => {})
}

export interface RealSenderSetup {
  /** Session options on top of the defaults. */
  readonly options?: Partial<AdaptiveSessionOptions>
  /** Touch the real sender before the session wires its listeners. */
  readonly prepareSender?: (sender: RTCRtpSender) => void
}

export function makeRealSenderSession(
  consumerKind: BrokerConsumerKind,
  setup: RealSenderSetup = {},
): RealSenderSession {
  const module: unknown = werift
  if (!isWerift(module)) throw new Error('werift does not expose RtpHeader / RtpPacket')
  bindWerift(module)

  const logs: LogEntry[] = []
  const record = (message: string, ctx?: { tags?: { deviceId?: number }; meta?: object }) => {
    logs.push({ message, tags: ctx?.tags, meta: { ...ctx?.meta } })
  }
  const logger = { info: record, debug: record, warn: record, error: record }
  const session: AdaptiveSession = Reflect.construct(AdaptiveSession, [
    {
      sessionId: 'sess-1',
      deviceId: 615,
      source: parkedSource(),
      logger,
      consumerKind,
      ...setup.options,
    },
  ])

  const wire: WirePacket[] = []
  const seen = new Set<number>()
  const sender = new RTCRtpSender('video', {
    retransmissionHistory: { maxPackets: NACK_HISTORY_PACKETS },
  })
  sender.codec = new RTCRtpCodecParameters({
    mimeType: 'video/H264',
    clockRate: 90_000,
    payloadType: 96,
  })
  // The sender-report loop runs on real timers and is not under test.
  Reflect.set(sender, 'rtcpRunning', true)
  Reflect.set(sender, 'dtlsTransport', {
    state: 'connected',
    transportSequenceNumber: 0,
    sendRtp: async (payload: Buffer, header: RtpHeader) => {
      const seq = header.sequenceNumber
      wire.push({
        at: Date.now(),
        seq,
        rtpTs: header.timestamp,
        marker: header.marker,
        payload,
        resend: seen.has(seq),
      })
      seen.add(seq)
      return payload.length
    },
  })
  const audio: Array<{ at: number }> = []
  Reflect.set(session, 'videoSender', sender)
  Reflect.set(session, 'audioSender', {
    sendRtp: (_packet: RtpPacket) => audio.push({ at: Date.now() }),
  })
  setup.prepareSender?.(sender)
  Reflect.apply(Reflect.get(session, 'setupPliListener'), session, [])

  const media = { senderSsrc: 1, mediaSourceSsrc: sender.ssrc }
  return {
    session,
    wire,
    audio,
    logs,
    frame: (keyframe) => {
      const nals = keyframe ? keyframeNals() : [access(0x41, DELTA_BYTES)]
      if (keyframe) Reflect.set(session, 'lastKeyframeNals', nals)
      Reflect.apply(Reflect.get(session, 'writeVideoNals'), session, [
        nals,
        (Date.now() * 90) >>> 0,
        'H264',
      ])
    },
    writeAudio: () => {
      Reflect.apply(Reflect.get(session, 'writeAudio'), session, [Buffer.alloc(160), 1, 'Pcmu'])
    },
    nack: (lost) => {
      sender.handleRtcpPacket(
        new RtcpTransportLayerFeedback({
          feedback: new GenericNack({ ...media, lost: [...lost] }),
        }),
      )
    },
    pli: () => {
      sender.handleRtcpPacket(
        new RtcpPayloadSpecificFeedback({
          feedback: new PictureLossIndication({ senderSsrc: 1, mediaSsrc: sender.ssrc }),
        }),
      )
    },
    receiverReport: (fractionLost) => {
      sender.handleRtcpPacket(
        new RtcpRrPacket({
          ssrc: 1,
          reports: [
            new RtcpReceiverInfo({
              ssrc: sender.ssrc,
              fractionLost,
              packetsLost: 0,
              highestSequence: 0,
              jitter: 0,
              lsr: 0,
              dlsr: 0,
            }),
          ],
        }),
      )
    },
    cacheKeyframe: () => {
      Reflect.set(session, 'lastKeyframeNals', keyframeNals())
    },
  }
}
