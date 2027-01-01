/**
 * The checks on who is at the other end of a WebRTC connection. Every connection to a client has them:
 * the live view, playback and talk ({@link AdaptiveSession}) and the media data channel.
 *
 *  - A connectivity check is answered, and gives us an address, only when it is signed with the password
 *    that our description gave to the peer. Where it comes from does not matter here: a relay and a
 *    client far away are as good as one at home.
 *  - The handshake ends only with the peer of the description: it shows the certificate whose
 *    fingerprint the description has, and signs this handshake with its key. The stack checks both in
 *    either role, before anything is sent to the peer or taken from it; what is here is told when it
 *    ended a handshake for that, and says why.
 */
import { hasIntegrity } from './stun-integrity.js'
import {
  type DtlsTransport,
  type HandshakeFailure,
  type IceConnection,
  isDtlsTransport,
  isIceProtocol,
  transportFactoryOf,
} from './werift-structures.js'

export type PeerRefusal =
  | 'no certificate named'
  | 'another certificate'
  | 'no proof of the key'
  | 'a handshake that is not valid'

export interface PeerGuard {
  /** Connectivity checks that were not answered. */
  readonly unsigned: number
}

const NOT_OURS = 'this WebRTC stack is not the one the checks are made for'

/** The alert of a signature that is not the key's (RFC 5246 §7.2: decrypt_error). */
const ALERT_NO_PROOF = 51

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

/**
 * Why we ended a handshake, or `null` when it was not us: an alert of the peer and a handshake that
 * never finished say nothing about who the peer is.
 */
export function refusalOf({ error }: HandshakeFailure): PeerRefusal | null {
  if (error === undefined) return null
  if (error.errorDetail === 'fingerprint-failure') return 'another certificate'
  if (typeof error.sentAlert !== 'number') return null
  return error.sentAlert === ALERT_NO_PROOF
    ? 'no proof of the key'
    : 'a handshake that is not valid'
}

function watchHandshake(transport: DtlsTransport, refused: (reason: PeerRefusal) => void): void {
  transport.addEventListener('error', (failure) => {
    const reason = refusalOf(failure)
    if (reason !== null) refused(reason)
  })
}

/** For a description that names no certificate the stack starts no handshake, and says nothing. */
function watchUnnamed(transport: DtlsTransport, refused: (reason: PeerRefusal) => void): void {
  transport.iceTransport.onStateChange.subscribe((state) => {
    if (state === 'connected' && !transport.hasRemoteParameters) refused('no certificate named')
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
  factory.createTransport = (...args) => {
    const transport = make(...args)
    if (!isDtlsTransport(transport)) throw new Error(NOT_OURS)
    guardIce(transport.iceTransport.connection, () => {
      unsigned += 1
    })
    watchHandshake(transport, refused)
    watchUnnamed(transport, refused)
    return transport
  }
  return {
    get unsigned() {
      return unsigned
    },
  }
}
