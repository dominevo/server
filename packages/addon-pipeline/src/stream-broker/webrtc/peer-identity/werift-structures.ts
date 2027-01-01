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
  readonly localUsername: string
  readonly localPassword: string
  /** The password of every name this connection had, by name: an ICE restart takes a new one. */
  readonly userHistory: Readonly<Record<string, string>>
  /** One for each of our addresses. */
  readonly protocols: readonly { readonly transport: UdpSocketPort }[]
  /** Called once for each protocol, before anything arrives on it. */
  ensureProtocol: (protocol: IceProtocol) => void
}

/** Why the stack ended a handshake: its `RTCError`, as far as it is read here. */
export interface HandshakeFailure {
  readonly error?: { readonly errorDetail?: unknown; readonly sentAlert?: unknown }
}

export type HandshakeFailureListener = (failure: HandshakeFailure) => void

export interface DtlsTransport {
  readonly iceTransport: {
    readonly connection: IceConnection
    /** `connected` once the peer can be reached, which is when a handshake would start. */
    readonly onStateChange: { subscribe(listener: (state: string) => void): unknown }
  }
  dataReceiver: (data: Buffer) => void
  readonly onStateChange: { subscribe(listener: (state: string) => void): unknown }
  /** Whether a description named a certificate for the peer: without one no handshake starts. */
  readonly hasRemoteParameters: boolean
  /** `error` is said once, for a handshake that the stack ended. */
  addEventListener: (type: 'error', listener: HandshakeFailureListener) => void
}

export interface TransportFactory {
  createTransport: (...args: readonly unknown[]) => unknown
}

type Fields = Readonly<Record<string, unknown>>
export const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null

const isEvent = (value: unknown): boolean => isObject(value) && typeof value.execute === 'function'

const isIceConnection = (value: unknown): value is IceConnection =>
  isObject(value) &&
  typeof value.localUsername === 'string' &&
  typeof value.localPassword === 'string' &&
  isObject(value.userHistory) &&
  Array.isArray(value.protocols) &&
  typeof value.ensureProtocol === 'function'

export const isDtlsTransport = (value: unknown): value is DtlsTransport =>
  isObject(value) &&
  typeof value.dataReceiver === 'function' &&
  typeof value.addEventListener === 'function' &&
  typeof value.hasRemoteParameters === 'boolean' &&
  isObject(value.onStateChange) &&
  typeof value.onStateChange.subscribe === 'function' &&
  isObject(value.iceTransport) &&
  isObject(value.iceTransport.onStateChange) &&
  typeof value.iceTransport.onStateChange.subscribe === 'function' &&
  isIceConnection(value.iceTransport.connection)

export const isIceProtocol = (value: unknown): value is IceProtocol =>
  isObject(value) && isEvent(value.onRequestReceived)

const isTransportFactory = (value: unknown): value is TransportFactory =>
  isObject(value) && typeof value.createTransport === 'function'

/** Makes every transport of this peer connection, or `null` when this is another werift. */
export function transportFactoryOf(peer: unknown): TransportFactory | null {
  const factory = isObject(peer) ? peer.secureManager : null
  return isTransportFactory(factory) ? factory : null
}
