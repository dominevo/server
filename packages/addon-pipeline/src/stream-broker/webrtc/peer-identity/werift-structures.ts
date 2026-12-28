/**
 * What the checks on a peer need of werift beside its public face, as structures that are CHECKED at run
 * time: a version that no longer has one of them connects nobody, instead of connecting somebody who
 * was not checked. The version is pinned exactly (`patches/`).
 */

export type SourceAddress = readonly [address: string, port: number]

export interface UdpSocketPort {
  onData: (data: Buffer, from: SourceAddress) => void
}

/** The part of werift's `Event` that is replaced here. */
export interface WeriftEvent<A extends readonly unknown[]> {
  execute: (...args: A) => void
}

/** A socket of ours or an address at a relay: what a question arrived on. */
export interface IceProtocol {
  readonly onRequestReceived: WeriftEvent<[message: unknown, from: SourceAddress, data: Buffer]>
}

export interface IceConnection {
  /** The stack asks a public server for our address when nobody named one. */
  stunServer: unknown
  readonly localUsername: string
  readonly localPassword: string
  /** The password of every name this connection had, by name: an ICE restart takes a new one. */
  readonly userHistory: Readonly<Record<string, string>>
  /** One for each of our addresses. */
  readonly protocols: readonly { readonly transport: UdpSocketPort }[]
  /** Called once for each protocol, before anything arrives on it. */
  ensureProtocol: (protocol: IceProtocol) => void
}

export interface HandshakeMessage {
  readonly msg_type: number
  readonly fragment: Buffer
  serialize(): Buffer
}

export interface HandshakeRandom {
  serialize(): Buffer
}

export interface DtlsSocket {
  readonly options: { certificateRequest?: boolean }
  readonly cipher: {
    readonly localRandom: HandshakeRandom
    readonly remoteRandom?: HandshakeRandom
  }
  /** Both sides' messages of this handshake, in the order of the protocol. */
  readonly dtls: { readonly sortedHandshakeCache: readonly HandshakeMessage[] }
  readonly onData: WeriftEvent<[data: Buffer]>
  onHandleHandshakes: (messages: readonly HandshakeMessage[]) => Promise<void>
}

export interface FingerprintLine {
  readonly algorithm: string
  readonly value: string
}

export interface DtlsTransport {
  readonly role: string
  readonly dtls?: DtlsSocket
  readonly iceTransport: { readonly connection: IceConnection }
  /** Of the other side's description: the lines of the session and of the media. */
  readonly remoteParameters?: { readonly fingerprints: readonly FingerprintLine[] }
  dataReceiver: (data: Buffer) => void
  readonly onStateChange: { subscribe(listener: (state: string) => void): unknown }
}

export interface TransportFactory {
  createTransport: () => unknown
}

type Fields = Readonly<Record<string, unknown>>
export const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null

const isEvent = (value: unknown): boolean => isObject(value) && typeof value.execute === 'function'

const isIceConnection = (value: unknown): value is IceConnection =>
  isObject(value) &&
  'stunServer' in value &&
  typeof value.localUsername === 'string' &&
  typeof value.localPassword === 'string' &&
  isObject(value.userHistory) &&
  Array.isArray(value.protocols) &&
  typeof value.ensureProtocol === 'function'

export const isDtlsTransport = (value: unknown): value is DtlsTransport =>
  isObject(value) &&
  typeof value.role === 'string' &&
  typeof value.dataReceiver === 'function' &&
  isObject(value.onStateChange) &&
  typeof value.onStateChange.subscribe === 'function' &&
  isObject(value.iceTransport) &&
  isIceConnection(value.iceTransport.connection)

export const isIceProtocol = (value: unknown): value is IceProtocol =>
  isObject(value) && isEvent(value.onRequestReceived)

export const isDtlsSocket = (value: unknown): value is DtlsSocket =>
  isObject(value) &&
  isObject(value.options) &&
  isObject(value.cipher) &&
  isObject(value.dtls) &&
  Array.isArray(value.dtls.sortedHandshakeCache) &&
  isEvent(value.onData) &&
  typeof value.onHandleHandshakes === 'function'

const isTransportFactory = (value: unknown): value is TransportFactory =>
  isObject(value) && typeof value.createTransport === 'function'

/** Makes every transport of this peer connection, or `null` when this is another werift. */
export function transportFactoryOf(peer: unknown): TransportFactory | null {
  const factory = isObject(peer) ? peer.secureManager : null
  return isTransportFactory(factory) ? factory : null
}
