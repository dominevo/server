import { MEDIA_SUBPROTOCOL } from '@dominevo/types'
import * as werift from 'werift'
import { type RTCDataChannel, RTCPeerConnection } from 'werift'
import type { WeriftModule } from '../../../webrtc/werift-types.js'
import { type PeerInternals, peerInternalsOf } from '../../werift-internals.js'

function isWerift(value: unknown): value is WeriftModule {
  return typeof value === 'object' && value !== null && 'RTCPeerConnection' in value
}

/** The real WebRTC stack, bound here because its lazy import is not one that a spec runner follows. */
export async function realWerift(): Promise<WeriftModule> {
  const module: unknown = werift
  if (!isWerift(module)) throw new Error('this is no WebRTC stack')
  return module
}

/** What a browser says about its own addresses: a name that only it can resolve, or nothing. */
export type Candidates = 'hidden' | 'none'

const HIDDEN = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.local'

export interface ChannelOptions {
  readonly label?: string
  readonly channel?: { readonly ordered?: boolean; readonly maxRetransmits?: number }
  readonly candidates?: Candidates
}

/** A browser's side of the connection, on the same real stack: one channel and an offer. */
export class ChannelCaller {
  readonly channel: RTCDataChannel
  // Nothing of a spec leaves the machine.
  private readonly peer = new RTCPeerConnection({ iceServers: [], iceUseDefaultStunServer: false })

  constructor(private readonly options: ChannelOptions = {}) {
    this.channel = this.addChannel(options.label, options.channel)
  }

  get internals(): PeerInternals {
    const internals = peerInternalsOf(this.peer)
    if (internals === null) throw new Error('this stack has other insides')
    return internals
  }

  addChannel(label: string = MEDIA_SUBPROTOCOL, channel: ChannelOptions['channel'] = {}) {
    return this.peer.createDataChannel(label, channel)
  }

  async offer(): Promise<string> {
    await this.peer.setLocalDescription(await this.peer.createOffer())
    const lines = (this.peer.localDescription?.sdp ?? '').split('\r\n')
    const named = lines.map((line) =>
      line.replace(/^(a=candidate:\S+ \d \S+ \d+ )\S+/, `$1${HIDDEN}`),
    )
    return this.options.candidates === 'none'
      ? named.filter((line) => !/^a=(?:candidate|end-of-candidates)/.test(line)).join('\r\n')
      : named.join('\r\n')
  }

  async take(answer: string): Promise<void> {
    await this.peer.setRemoteDescription({ type: 'answer', sdp: answer })
    // Not every client keeps to the size of a message that the hub named: the hub must.
    Object.assign(this.internals.transport, { remoteMaxMessageSize: 0 })
  }

  /** The client's software goes deaf: it asks to be kept, and takes nothing. */
  stopReading(): void {
    this.internals.dtls.dataReceiver = () => {}
  }

  /** The client is gone without a word, as when its battery is empty. */
  vanish(): void {
    for (const { transport } of this.internals.ice.protocols) {
      transport.onData = () => {}
      Object.assign(transport, { send: async () => {} })
    }
  }

  /** As a page closes: the channel, then the connection. */
  leave(): void {
    this.channel.stateChanged.subscribe((state) => {
      if (state === 'closed') void this.close()
    })
    this.channel.close()
  }

  async close(): Promise<void> {
    await this.peer.close()
  }
}
