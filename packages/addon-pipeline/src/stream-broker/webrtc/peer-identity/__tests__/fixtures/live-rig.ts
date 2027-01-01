import * as werift from 'werift'
import { type RTCDataChannel, type RTCDtlsTransport, RTCPeerConnection } from 'werift'
import type { AdaptiveSessionOptions } from '../../../session.js'
import { AdaptiveSession, bindWerift } from '../../../session.js'
import { asLogger, type MediaFrame } from '../../../types.js'
import type { WeriftModule } from '../../../werift-types.js'

type PeerOptions = NonNullable<ConstructorParameters<typeof RTCPeerConnection>[0]>
export type DtlsConnection = NonNullable<RTCDtlsTransport['dtls']>

/** On this machine only: one address, and no server on the internet is asked for ours. */
class LocalPeer extends RTCPeerConnection {
  constructor(options: PeerOptions = {}) {
    super({
      ...options,
      iceServers: options.iceTransportPolicy === 'relay' ? options.iceServers : [],
      iceUseDefaultStunServer: false,
      iceUseIpv4: false,
      iceUseIpv6: false,
      iceAdditionalHostAddresses: ['127.0.0.1'],
    })
  }
}

function isWerift(value: unknown): value is WeriftModule {
  return typeof value === 'object' && value !== null && 'RtpPacket' in value
}

export interface LogLine {
  readonly message: string
  readonly deviceId: number | undefined
  readonly meta: Readonly<Record<string, unknown>>
}

const DEVICE = 615
const FRAME_MS = 40
const START_CODE = Buffer.from([0, 0, 0, 1])
const nal = (head: number, bytes: number): Buffer =>
  Buffer.concat([START_CODE, Buffer.from([head]), Buffer.alloc(bytes, 7)])
const KEYFRAME = Buffer.concat([nal(0x67, 8), nal(0x68, 4), nal(0x65, 900)])

/** A camera whose every frame is a keyframe. */
async function* camera(): AsyncGenerator<MediaFrame, void, unknown> {
  for (let at = 0; ; at += FRAME_MS) {
    await new Promise((resolve) => setTimeout(resolve, FRAME_MS))
    yield {
      type: 'video',
      frame: { data: KEYFRAME, codec: 'H264', isKeyframe: true, timestampMicros: at * 1000 },
    }
  }
}

/** One live view of the hub, on the real WebRTC stack. */
export class LiveView {
  readonly lines: LogLine[] = []
  readonly commands: string[] = []
  /** The sound of the client that reached the camera. */
  readonly heard: Buffer[] = []
  /** Every connection the session made, as it made it. */
  readonly peers: RTCPeerConnection[] = []
  readonly session: AdaptiveSession

  constructor(options: Partial<AdaptiveSessionOptions> = {}) {
    const { peers } = this
    class SessionPeer extends LocalPeer {
      constructor(made: PeerOptions = {}) {
        super(made)
        peers.push(this)
      }
    }
    const module: unknown = { ...werift, RTCPeerConnection: SessionPeer }
    if (!isWerift(module)) throw new Error('this is no WebRTC stack')
    bindWerift(module)
    const record = (
      message: string,
      context?: { tags?: { deviceId?: number }; meta?: Record<string, unknown> },
    ): void => {
      this.lines.push({ message, deviceId: context?.tags?.deviceId, meta: { ...context?.meta } })
    }
    this.session = new AdaptiveSession({
      sessionId: 'live-1',
      deviceId: DEVICE,
      source: camera(),
      logger: asLogger({ info: record, warn: record, error: record, debug: record }),
      intercom: { onAudioReceived: async (payload) => void this.heard.push(payload) },
      ...options,
    })
    this.session.onControlMessage((raw) => this.commands.push(raw))
  }

  get refusals(): readonly LogLine[] {
    return this.lines.filter((line) => line.message === 'WebRTC peer refused — closing session')
  }
}

export interface ClientOptions {
  /** Touches its side of the handshake before the first message. */
  readonly handshake?: (dtls: DtlsConnection) => void
  /** What it does to the description it sends. */
  readonly describe?: (sdp: string) => string
  /** Sends its addresses later, one by one, instead of in the description. */
  readonly trickles?: boolean
  /** Sends sound as well as receiving it. */
  readonly speaks?: boolean
}

/** What a browser can play. */
const codecs = (): PeerOptions['codecs'] => ({
  video: [
    new werift.RTCRtpCodecParameters({
      mimeType: 'video/H264',
      clockRate: 90_000,
      payloadType: 96,
      parameters: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
    }),
  ],
  audio: [
    new werift.RTCRtpCodecParameters({
      mimeType: 'audio/PCMU',
      clockRate: 8000,
      payloadType: 0,
      channels: 1,
    }),
  ],
})

/** A client of the live view, on the same real stack. */
export class LiveClient {
  readonly peer: RTCPeerConnection
  packets = 0
  private readonly mine: unknown[] = []

  constructor(
    private readonly options: ClientOptions = {},
    peer: PeerOptions = {},
  ) {
    this.peer = new LocalPeer({ codecs: codecs(), ...peer })
    this.peer.onIceCandidate.subscribe((candidate) => {
      if (candidate !== undefined) this.mine.push(candidate.toJSON())
    })
    this.peer.onRemoteTransceiverAdded.subscribe((transceiver) => this.count(transceiver))
  }

  /** Before the connection starts. */
  private prepare(): void {
    for (const transport of this.peer.dtlsTransports) {
      transport.onStateChange.subscribe((state) => {
        if (state !== 'connecting') return
        queueMicrotask(() => {
          if (transport.dtls !== undefined) this.options.handshake?.(transport.dtls)
        })
      })
    }
  }

  private count(transceiver: werift.RTCRtpTransceiver): void {
    transceiver.onTrack.subscribe((track) => {
      track.onReceiveRtp.subscribe(() => {
        this.packets += 1
      })
    })
  }

  private description(): string {
    const sdp = this.peer.localDescription?.sdp ?? ''
    const sent = this.options.trickles
      ? sdp
          .split('\r\n')
          .filter((line) => !/^a=(?:candidate|end-of-candidates)/.test(line))
          .join('\r\n')
      : sdp
    return this.options.describe?.(sent) ?? sent
  }

  private async trickle(view: LiveView): Promise<void> {
    if (!this.options.trickles) return
    for (const candidate of this.mine) await view.session.addIceCandidate(candidate)
  }

  /** The client offers, as the app, a browser and a voice assistant do. */
  async offer(view: LiveView, nonTrickle = true): Promise<RTCDataChannel> {
    const channel = this.peer.createDataChannel('dominevo-control')
    this.count(this.peer.addTransceiver('video', { direction: 'recvonly' }))
    const direction = this.options.speaks ? 'sendrecv' : 'recvonly'
    this.count(this.peer.addTransceiver('audio', { direction }))
    await this.peer.setLocalDescription(await this.peer.createOffer())
    this.prepare()
    const offer = { sdp: this.description(), type: 'offer' } as const
    const answer = await view.session.handleOffer(offer, { nonTrickle })
    await this.peer.setRemoteDescription(answer)
    await this.trickle(view)
    if (!nonTrickle) await this.poll(view)
    return channel
  }

  /**
   * Sends one packet of sound at once, under the keys of its own side of the handshake, without
   * waiting to hear from the hub. Only for the side that sends the first message of the handshake.
   */
  async speakNow(payload: Buffer, sequenceNumber: number): Promise<void> {
    const transport = this.peer.dtlsTransports[0]
    const ssrc = this.peer.getSenders().find((sender) => sender.kind === 'audio')?.ssrc
    if (transport === undefined || ssrc === undefined) throw new Error('nothing to speak with')
    transport.updateSrtpSession()
    const timestamp = sequenceNumber * 160
    const header = new werift.RtpHeader({ payloadType: 0, sequenceNumber, timestamp, ssrc })
    await transport.iceTransport.connection.send(transport.srtp.encrypt(payload, header))
  }

  private async poll(view: LiveView): Promise<void> {
    let done = false
    while (!done) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      const snapshot = view.session.getIceCandidatesSnapshot()
      done = snapshot.done
      if (!done) continue
      for (const candidate of snapshot.candidates) {
        await this.peer.addIceCandidate({
          candidate: candidate.candidate,
          sdpMid: candidate.sdpMid ?? undefined,
          sdpMLineIndex: candidate.sdpMLineIndex ?? undefined,
        })
      }
    }
  }

  /** The hub offers and the client answers, as a page that asks for a session does. */
  async answer(view: LiveView): Promise<void> {
    await this.peer.setRemoteDescription(await view.session.createOffer())
    if (this.options.speaks) {
      for (const transceiver of this.peer.getTransceivers()) {
        if (transceiver.kind === 'audio') transceiver.setDirection('sendrecv')
      }
    }
    await this.peer.setLocalDescription(await this.peer.createAnswer())
    this.prepare()
    // Resolves when the live view started or was closed.
    await view.session.handleAnswer({ sdp: this.description(), type: 'answer' })
    await this.trickle(view)
  }

  async close(): Promise<void> {
    await this.peer.close()
  }
}
