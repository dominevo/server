/**
 * The checks on who is at the other end of a WebRTC connection. Every connection to a client has them:
 * the live view, playback and talk ({@link AdaptiveSession}) and the media data channel.
 *
 *  - A connectivity check is answered, and gives us an address, only when it is signed with the password
 *    that our description gave to the peer. Where it comes from does not matter here: a relay and a
 *    client far away are as good as one at home.
 *  - The handshake ends only with the peer of the description ({@link gateHandshake}).
 */
import { gateHandshake, type PeerRefusal } from './handshake-gate.js'
import { hasIntegrity } from './stun-integrity.js'
import {
  type DtlsTransport,
  type IceConnection,
  isDtlsSocket,
  isDtlsTransport,
  isIceProtocol,
  transportFactoryOf,
} from './werift-structures.js'

export interface PeerGuard {
  /** Connectivity checks that were not answered. */
  readonly unsigned: number
}

const NOT_OURS = 'this WebRTC stack is not the one the checks are made for'

function passwordFor(ice: IceConnection, username: string): string | undefined {
  // `ours:theirs`. Theirs may not be known yet: a check can come before the description.
  const [name = ''] = username.split(':')
  if (name === ice.localUsername) return ice.localPassword
  return Object.hasOwn(ice.userHistory, name) ? ice.userHistory[name] : undefined
}

function guardIce(ice: IceConnection, unsigned: () => void): void {
  const ensure = ice.ensureProtocol.bind(ice)
  ice.ensureProtocol = (protocol) => {
    if (!isIceProtocol(protocol)) throw new Error(NOT_OURS)
    ensure(protocol)
    const requests = protocol.onRequestReceived
    const answer = requests.execute
    requests.execute = (message, from, data) => {
      if (hasIntegrity(data, (username) => passwordFor(ice, username))) answer(message, from, data)
      else unsigned()
    }
  }
}

function guardDtls(transport: DtlsTransport, refused: (reason: PeerRefusal) => void): void {
  transport.onStateChange.subscribe((state) => {
    if (state !== 'connecting') return
    // The stack says so just before it makes the socket, and reads nothing from it in between.
    queueMicrotask(() => {
      const { dtls } = transport
      if (isDtlsSocket(dtls)) return gateHandshake(transport, dtls, refused)
      transport.dataReceiver = () => {}
      refused('a WebRTC stack that cannot be checked')
    })
  })
}

/**
 * Guards every transport that `peer` makes from now on: call it before the first track, channel or
 * description. `refused` is called once for a transport that shows somebody else; the caller closes
 * the connection. Throws when the checks cannot be put in.
 */
export function guardPeer(peer: unknown, refused: (reason: PeerRefusal) => void): PeerGuard {
  const factory = transportFactoryOf(peer)
  if (factory === null) throw new Error(NOT_OURS)
  let unsigned = 0
  const make = factory.createTransport.bind(factory)
  factory.createTransport = () => {
    const transport = make()
    if (!isDtlsTransport(transport)) throw new Error(NOT_OURS)
    guardIce(transport.iceTransport.connection, () => {
      unsigned += 1
    })
    guardDtls(transport, refused)
    return transport
  }
  return {
    get unsigned() {
      return unsigned
    },
  }
}
