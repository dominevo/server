/**
 * One WebRTC connection that carries one data channel and nothing else (planning#1368).
 *
 * The hub answers with its own addresses and calls nobody: no STUN, no TURN, no address of the client.
 * The client's browser may hide its address (`.local`) or have none to offer; it asks, and the hub
 * answers where a signed question came from ({@link ClientSources}).
 */
import { MEDIA_CHANNEL_OPEN_MAX_MS, MEDIA_SUBPROTOCOL } from '@dominevo/types'
import { SOCKET_MESSAGE_MAX_BYTES } from '../media-socket/limits.js'
import { guardPeer } from '../webrtc/peer-identity/guard-peer.js'
import type { WeriftDataChannel, WeriftModule } from '../webrtc/werift-types.js'
import { type ChannelOffer, describeChannelOffer } from './channel-offer.js'
import { ClientSources } from './client-sources.js'
import { PARTS_MAX_BYTES, PARTS_MAX_COUNT, STREAMS_MAX } from './limits.js'
import type { ChannelEvents, ChannelSender, ReliableChannel } from './reliable-channel.js'
import { shortenTimeouts, watchSender } from './retransmission-timeout.js'
import {
  type PeerInternals,
  peerInternalsOf,
  type SctpReceiver,
  type SctpSocket,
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
function holdsTooMuch(receiver: SctpReceiver): boolean {
  if (receiver.advertisedRwnd < 0 || receiver.sackMisOrdered.size > PARTS_MAX_COUNT) return true
  if (receiver.inboundStreams.size > STREAMS_MAX) return true
  for (const stream of receiver.inboundStreams.values()) {
    if (stream.reassembly.length > PARTS_MAX_COUNT) return true
  }
  return false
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
    channel.maxRetransmits === null &&
    channel.maxPacketLifeTime === null
  )
}

class ChannelPeer {
  private readonly peer: InstanceType<WeriftModule['RTCPeerConnection']>
  private readonly openTimer: ReturnType<typeof setTimeout>
  private internals: PeerInternals | null = null
  private events: ChannelEvents | null = null
  private senderNow: (() => ChannelSender) | null = null
  private over = false

  constructor(private readonly input: AnswerChannelInput) {
    this.peer = new input.werift.RTCPeerConnection({
      iceServers: [],
      // Nobody on the internet is asked for our address.
      iceUseDefaultStunServer: false,
      // Our own list, instead of every address the system has.
      iceUseIpv4: false,
      iceUseIpv6: false,
      iceAdditionalHostAddresses: [...input.addresses],
    })
    guardPeer(this.peer, () => this.close('not the client of the offer'))
    this.openTimer = setTimeout(() => this.close('not open in time'), MEDIA_CHANNEL_OPEN_MAX_MS)
    this.peer.onDataChannel.subscribe((channel) => this.offered(channel))
  }

  async answer(): Promise<string> {
    const { offer, addresses } = this.input
    await this.peer.setRemoteDescription({ type: 'offer', sdp: describeChannelOffer(offer) })
    const internals = peerInternalsOf(this.peer)
    if (internals === null) throw new Error('this WebRTC stack is not the one the door is made for')
    this.internals = internals
    const { ice, sctp, dtls, transport } = internals
    sctp.association.receiver.advertisedRwnd = PARTS_MAX_BYTES
    // From inside the stack's own handling of a packet: ended after it.
    shortenTimeouts(sctp.association, () =>
      queueMicrotask(() => this.close('the stack keeps no round trip')),
    )
    this.senderNow = watchSender(sctp.association)
    dtls.onStateChange.subscribe((state) => this.changed(state))
    dtls.dataReceiver = (data) => this.receive(sctp, data)
    const flushed = sctp.onSackReceived
    sctp.onSackReceived = () => {
      this.events?.arrived()
      return flushed()
    }
    // A new association has none of the bounds above, and numbers its packets anew.
    const again = transport.createSctpAssociation.bind(transport)
    transport.createSctpAssociation = () => {
      again()
      dtls.dataReceiver = () => {}
      this.close('the association started again')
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

  private changed(state: string): void {
    if (state !== 'closed' && state !== 'failed') return
    // The stack says why it ended a handshake right after it says that it failed: that word is first.
    queueMicrotask(() => this.close(`the connection is ${state}`))
  }

  private receive(sctp: SctpSocket, data: Buffer): void {
    if (this.over) return
    this.events?.heard()
    const { receiver } = sctp.association
    const bound = (): void => {
      if (holdsTooMuch(receiver)) this.close('too much of it in parts')
    }
    const rest = sctp.handleData(data)
    if (rest === undefined) return bound()
    rest
      .then(bound)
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

  private channelOf(channel: WeriftDataChannel, sctp: SctpSocket): ReliableChannel {
    const { outbound, sender } = sctp.association
    return {
      send: (message) => {
        if (this.over || channel.readyState.startsWith('clos'))
          throw new Error('the channel is closed')
        channel.send(typeof message === 'string' ? message : Buffer.from(message))
        return (outbound.localTsn - 1) >>> 0
      },
      has: (packet) => !isAfter(packet, sender.lastSackedTsn),
      sender: () => this.senderNow?.() ?? null,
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
