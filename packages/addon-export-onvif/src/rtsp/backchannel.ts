/**
 * The ONVIF audio backchannel: the SDP track a client may send audio on, the RTP it sends, and
 * the relay that hands that audio to the camera's `intercom` provider.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { CameraGateway, TalkCodec } from '../camera-bridge.js'

export const BACKCHANNEL_REQUIRE = 'www.onvif.org/ver20/backchannel'
export const BACKCHANNEL_CONTROL = 'backchannel'
const PAYLOAD_PCMU = 0
const PAYLOAD_PCMA = 8
export const DEFAULT_SILENCE_MS = 5000

/** True when the client's `Require` header asks for the ONVIF backchannel. */
export function requiresBackchannel(require: string | undefined): boolean {
  return require?.split(',').some((v) => v.trim().toLowerCase() === BACKCHANNEL_REQUIRE) === true
}

/**
 * The upstream SDP plus a `sendonly` PCMU track, so the client knows where to send audio. The SDP
 * is unchanged when the backchannel is not offered.
 */
export function withBackchannelTrack(sdp: string, offered: boolean): string {
  if (!offered) return sdp
  const lines = sdp.replace(/\r?\n$/, '').split(/\r?\n/)
  return [
    ...lines,
    'm=audio 0 RTP/AVP 0',
    'a=control:' + BACKCHANNEL_CONTROL,
    'a=rtpmap:0 PCMU/8000',
    'a=sendonly',
    '',
  ].join('\r\n')
}

export interface RtpPacket {
  readonly payloadType: number
  readonly sequenceNumber: number
  readonly payload: Buffer
}

/** The RTP packet's header fields and payload; null for anything shorter than a header. */
export function parseRtp(packet: Buffer): RtpPacket | null {
  if (packet.length < 12 || (packet[0] ?? 0) >> 6 !== 2) return null
  const first = packet[0] ?? 0
  const csrcCount = first & 0x0f
  let offset = 12 + csrcCount * 4
  if ((first & 0x10) !== 0) {
    if (packet.length < offset + 4) return null
    offset += 4 + packet.readUInt16BE(offset + 2) * 4
  }
  let end = packet.length
  if ((first & 0x20) !== 0) end -= packet[packet.length - 1] ?? 0
  if (offset >= end) return null
  return {
    payloadType: (packet[1] ?? 0) & 0x7f,
    sequenceNumber: packet.readUInt16BE(2),
    payload: packet.subarray(offset, end),
  }
}

function codecOf(payloadType: number): TalkCodec | null {
  if (payloadType === PAYLOAD_PCMU) return 'g711ulaw'
  if (payloadType === PAYLOAD_PCMA) return 'g711alaw'
  return null
}

export interface TalkRelayOptions {
  readonly deviceId: number
  readonly gateway: CameraGateway
  readonly logger: IScopedLogger
  readonly silenceMs?: number
}

/**
 * Client audio to the camera: opens a talk session on the first packet, pushes every packet in
 * arrival order, and closes the session on `end()` or after `silenceMs` without audio.
 */
export class TalkRelay {
  private talking = false
  private chain: Promise<unknown> = Promise.resolve()
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly options: TalkRelayOptions) {}

  get active(): boolean {
    return this.talking
  }

  onRtp(packet: Buffer): void {
    const rtp = parseRtp(packet)
    if (rtp === null) return
    const codec = codecOf(rtp.payloadType)
    const { deviceId, gateway, logger } = this.options
    if (codec === null) {
      logger.warn('backchannel audio dropped: unsupported payload type', {
        tags: { deviceId },
        meta: { payloadType: rtp.payloadType },
      })
      return
    }
    this.arm()
    this.enqueue(async () => {
      if (!this.talking) {
        this.talking = true
        await gateway.talkStart(deviceId)
      }
      const accepted = await gateway.talkPush(deviceId, rtp.payload, codec, rtp.sequenceNumber)
      if (!accepted) logger.debug('talk audio not accepted', { tags: { deviceId } })
    })
  }

  /** End the session (TEARDOWN, socket close, silence). Idempotent. */
  end(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    return this.enqueue(async () => {
      if (!this.talking) return
      this.talking = false
      await this.options.gateway.talkEnd(this.options.deviceId)
    })
  }

  private arm(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.end(), this.options.silenceMs ?? DEFAULT_SILENCE_MS)
    this.timer.unref()
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.chain.then(task).catch((err: unknown) => {
      this.options.logger.warn('talk relay step failed', {
        tags: { deviceId: this.options.deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    })
    this.chain = run
    return run
  }
}
