/**
 * One WebRTC connection that carries one data channel and nothing else (planning#1368).
 *
 * The hub answers with its own addresses and calls nobody: no STUN, no TURN, no address of the client.
 * The client's browser may hide its address (`.local`) or have none to offer; it asks, and the hub
 * answers where a signed question came from ({@link ClientSources}).
 */
import { MEDIA_CHANNEL_OPEN_MAX_MS, MEDIA_SUBPROTOCOL } from '@dominevo/types'
import { SOCKET_MESSAGE_MAX_BYTES } from '../media-socket/limits.js'
import type { WeriftDataChannel, WeriftModule } from '../webrtc/werift-types.js'
import { type ChannelOffer, describeChannelOffer } from './channel-offer.js'
import { isClientOfOffer } from './client-certificate.js'
import { ClientSources } from './client-sources.js'
import { PARTS_MAX_BYTES, PARTS_MAX_COUNT, STREAMS_MAX } from './limits.js'
import type { ChannelEvents, ReliableChannel } from './reliable-channel.js'
import {
  handshakeOf,
  type PeerInternals,
  peerInternalsOf,
  type SctpAssociation,
} from './werift-internals.js'

export interface AnswerChannelInput {
  readonly werift: WeriftModule
  readonly offer: ChannelOffer
  /** Our own addresses. There is one socket on each. */
  readonly addresses: readonly string[]
  /** The channel is open. Answers who hears it. */
  readonly opened: (channel: ReliableChannel) => ChannelEvents
  /** It never opened, or it is over: nothing of it is left. Called once. */
  readonly closed: (detail: string) => void
}

export interface AnsweredChannel {
  readonly answer: string
  close(detail: string): void
}

const isAfter = (a: number, b: number): boolean => ((a - b) | 0) > 0

/** What a client left here in parts, against what an honest one can. */
function holdsTooMuch(sctp: SctpAssociation): boolean {
  if (sctp.advertisedRwnd < 0 || sctp.sackMisOrdered.size > PARTS_MAX_COUNT) return true
  const streams = Object.values(sctp.inboundStreams)
  if (streams.length > STREAMS_MAX) return true
  return streams.some((stream) => stream.reassembly.length > PARTS_MAX_COUNT)
}

const hostsOf = (sdp: string): readonly string[] =>
  sdp
    .split(/\r?\n/)
    .filter((line) => line.startsWith('a=candidate:'))
    .map((line) => line.split(' ')[4] ?? '')

/** Reliable, ordered and under our name: the only channel there is. */
function isOurs(channel: WeriftDataChannel): boolean {
  return (
    channel.label === MEDIA_SUBPROTOCOL &&
    channel.ordered === true &&
    channel.maxRetransmits === undefined &&
    channel.maxPacketLifeTime === undefined
  )
}

class ChannelPeer {
  private readonly peer: InstanceType<WeriftModule['RTCPeerConnection']>
  private readonly openTimer: ReturnType<typeof setTimeout>
  private internals: PeerInternals | null = null
  private events: ChannelEvents | null = null
  private over = false

  constructor(private readonly input: AnswerChannelInput) {
    this.peer = new input.werift.RTCPeerConnection({
      iceServers: [],
      // Our own list, instead of every address the system has.
      iceUseIpv4: false,
      iceUseIpv6: false,
      iceAdditionalHostAddresses: [...input.addresses],
    })
    this.openTimer = setTimeout(() => this.close('not open in time'), MEDIA_CHANNEL_OPEN_MAX_MS)
    this.peer.onDataChannel.subscribe((channel) => this.offered(channel))
  }

  async answer(): Promise<string> {
    const { offer, addresses } = this.input
    await this.peer.setRemoteDescription({ type: 'offer', sdp: describeChannelOffer(offer) })
    const internals = peerInternalsOf(this.peer)
    if (internals === null) throw new Error('this WebRTC stack is not the one the door is made for')
    this.internals = internals
    const { ice, sctp, dtls } = internals
    ice.stunServer = undefined
    sctp.advertisedRwnd = PARTS_MAX_BYTES
    dtls.onStateChange.subscribe((state) => this.secured(state))
    dtls.dataReceiver = (data) => this.receive(sctp, data)
    const flushed = sctp.onSackReceived
    sctp.onSackReceived = async () => {
      this.events?.arrived()
      await flushed()
    }
    // Opens a socket on every address and waits for all of them.
    await this.peer.setLocalDescription(await this.peer.createAnswer())
    const sources = new ClientSources({
      localUfrag: ice.localUsername,
      localPassword: ice.localPassword,
      remoteUfrag: offer.iceUfrag,
      heard: () => this.events?.heard(),
    })
    for (const { transport } of ice.protocols) sources.guard(transport)
    const answer = this.peer.localDescription?.sdp ?? ''
    const hosts = hostsOf(answer)
    if (hosts.length === 0) throw new Error('no address to answer with')
    if (hosts.some((host) => !addresses.includes(host)))
      throw new Error('an address that is not ours')
    if (this.over) throw new Error('closed while it was set up')
    return answer
  }

  close(detail: string): void {
    if (this.over) return
    this.free()
    this.events?.lost(detail)
    this.input.closed(detail)
  }

  private free(): void {
    this.over = true
    clearTimeout(this.openTimer)
    const { internals } = this
    if (internals !== null) internals.dtls.dataReceiver = () => {}
    // The stack closes its sockets first, and then has nothing left to say it with.
    const told = internals === null ? Promise.resolve() : internals.sctp.stop()
    told
      .catch(() => {})
      .then(() => this.peer.close())
      .catch(() => {})
  }

  /** The handshake is done, and nothing was taken from the client yet. */
  private secured(state: string): void {
    if (this.over || this.internals === null) return
    if (state === 'closed' || state === 'failed') return this.close(`the connection is ${state}`)
    if (state !== 'connected') return
    const handshake = handshakeOf(this.internals.dtls)
    if (handshake === null || !isClientOfOffer(handshake, this.input.offer.fingerprint)) {
      this.close('not the client of the offer')
    }
  }

  private receive(sctp: SctpAssociation, data: Buffer): void {
    if (this.over) return
    this.events?.heard()
    sctp
      .handleData(data)
      .then(() => {
        if (holdsTooMuch(sctp)) this.close('too much of it in parts')
      })
      .catch((err: unknown) => this.close(err instanceof Error ? err.message : String(err)))
  }

  private offered(channel: WeriftDataChannel): void {
    if (this.over || this.internals === null) return
    if (this.events !== null) return this.close('a second channel')
    if (!isOurs(channel)) return this.close('not the channel of this protocol')
    clearTimeout(this.openTimer)
    const events = this.input.opened(this.channelOf(channel, this.internals.sctp))
    this.events = events
    channel.stateChanged.subscribe((state) => {
      if (state === 'closed') this.close('the channel is closed')
    })
    channel.onMessage.subscribe((message) => {
      if (this.over) return
      if (Buffer.byteLength(message) > SOCKET_MESSAGE_MAX_BYTES) {
        return this.close('a message over the size')
      }
      if (typeof message === 'string') events.text(message)
      else events.binary(message)
    })
  }

  private channelOf(channel: WeriftDataChannel, sctp: SctpAssociation): ReliableChannel {
    return {
      send: (message) => {
        if (this.over || channel.readyState.startsWith('clos'))
          throw new Error('the channel is closed')
        channel.send(typeof message === 'string' ? message : Buffer.from(message))
        return (sctp.localTsn - 1) >>> 0
      },
      has: (packet) => !isAfter(packet, sctp.lastSackedTsn),
      end: () => channel.close(),
      destroy: () => {
        if (this.over) return
        this.free()
        this.input.closed('ended here')
      },
    }
  }
}

/** Answers an offer. Rejects when there is no answer to give; nothing is left of it then. */
export async function answerChannel(input: AnswerChannelInput): Promise<AnsweredChannel> {
  const peer = new ChannelPeer(input)
  try {
    return { answer: await peer.answer(), close: (detail) => peer.close(detail) }
  } catch (err: unknown) {
    peer.close(err instanceof Error ? err.message : String(err))
    throw err
  }
}
