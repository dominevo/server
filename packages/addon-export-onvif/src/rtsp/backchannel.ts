/**
 * The ONVIF audio backchannel: the SDP track a client may send audio on, the RTP it sends, and
 * the relay that hands that audio to the camera's `intercom` provider.
 */
import { type IScopedLogger, isSpeakerBusy, TalkRetry } from '@dominevo/types'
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
 * arrival order, and closes the session on `end()` or after `silenceMs` without audio. A session the
 * camera takes nothing of any more is ended too; `TalkRetry` says when a packet opens another.
 */
export class TalkRelay {
  private sessionId: string | null = null
  private readonly retry = new TalkRetry()
  private chain: Promise<unknown> = Promise.resolve()
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly options: TalkRelayOptions) {}

  get active(): boolean {
    return this.sessionId !== null
  }

  onRtp(packet: Buffer): void {
    const rtp = parseRtp(packet)
    if (rtp === null) return
    const codec = codecOf(rtp.payloadType)
    const { deviceId, logger } = this.options
    if (codec === null) {
      logger.warn('backchannel audio dropped: unsupported payload type', {
        tags: { deviceId },
        meta: { payloadType: rtp.payloadType },
      })
      return
    }
    this.arm()
    this.retry.sound()
    this.enqueue(async () => {
      const sessionId = this.sessionId ?? (await this.open())
      if (sessionId !== null) await this.push(sessionId, codec, rtp)
    })
  }

  /** `null`: not asked for yet, or the camera did not open one. */
  private async open(): Promise<string | null> {
    if (!this.retry.due()) return null
    const { deviceId, gateway, logger } = this.options
    try {
      this.sessionId = await gateway.talkStart(deviceId)
      this.retry.opened()
    } catch (err) {
      this.retry.notOpened()
      if (!isSpeakerBusy(err)) throw err
      if (this.retry.busy()) {
        logger.info('somebody else talks through the camera, waiting for the speaker', {
          tags: { deviceId },
        })
      }
    }
    return this.sessionId
  }

  private async push(sessionId: string, codec: TalkCodec, rtp: RtpPacket): Promise<void> {
    const { deviceId, gateway, logger } = this.options
    const { payload, sequenceNumber } = rtp
    try {
      if (await gateway.talkPush(deviceId, sessionId, payload, codec, sequenceNumber)) {
        this.retry.accepted()
        return
      }
      logger.debug('talk audio not accepted', { tags: { deviceId } })
      // Its turn may be over, and then only a new session is heard.
      if (!this.retry.refused()) return
    } catch (err) {
      const meta = { error: err instanceof Error ? err.message : String(err) }
      logger[this.retry.repeats ? 'debug' : 'warn']('talk audio could not be sent', {
        ...{ tags: { deviceId }, meta },
      })
    }
    logger[this.retry.repeats ? 'debug' : 'info'](
      'the camera does not take the talk audio, the talk starts over',
      { tags: { deviceId }, meta: { codec } },
    )
    this.retry.ended()
    await this.closeSession()
  }

  private async closeSession(): Promise<void> {
    const { sessionId } = this
    if (sessionId === null) return
    this.sessionId = null
    await this.options.gateway.talkEnd(this.options.deviceId, sessionId)
  }

  /** End the session (TEARDOWN, socket close, silence). Idempotent. */
  end(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    return this.enqueue(() => this.closeSession())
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
