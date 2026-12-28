/**
 * What the data channel door needs of werift beside its public face, as structures that are CHECKED at
 * run time: a version that no longer has one of them opens no channel, instead of opening one whose
 * bounds and checks are not there. The version is pinned exactly (`patches/`).
 */

export type SourceAddress = readonly [address: string, port: number]

export interface UdpSocketPort {
  onData: (data: Buffer, from: SourceAddress) => void
}

export interface IceConnection {
  /** The stack asks a public server for our address when nobody named one. */
  stunServer: unknown
  readonly localUsername: string
  readonly localPassword: string
  /** One for each of our addresses. */
  readonly protocols: readonly { readonly transport: UdpSocketPort }[]
}

export interface SctpAssociation {
  /** The number the next packet of data gets. */
  readonly localTsn: number
  /** The last number up to which the client has everything. */
  readonly lastSackedTsn: number
  /** What the client may still have on its way to us. */
  advertisedRwnd: number
  /** Packets that came before one that is missing. */
  readonly sackMisOrdered: ReadonlySet<number>
  readonly inboundStreams: Readonly<Record<string, { readonly reassembly: readonly unknown[] }>>
  onSackReceived: () => Promise<void>
  handleData(data: Buffer): Promise<void>
  /** Tells the client that it is over. */
  stop(): Promise<void>
}

export interface HandshakeMessage {
  readonly msg_type: number
  readonly fragment: Buffer
}

export interface DtlsHandshake {
  readonly cipher: {
    readonly remoteCertificate?: Buffer
    readonly localRandom: { serialize(): Buffer }
    readonly remoteRandom: { serialize(): Buffer }
  }
  readonly dtls: { readonly sortedHandshakeCache: readonly HandshakeMessage[] }
}

export interface DtlsTransport {
  readonly dtls?: DtlsHandshake
  dataReceiver: (data: Buffer) => void
  readonly onStateChange: { subscribe(listener: (state: string) => void): unknown }
}

export interface PeerInternals {
  readonly ice: IceConnection
  readonly sctp: SctpAssociation
  readonly dtls: DtlsTransport
}

type Fields = Readonly<Record<string, unknown>>
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null

const isIce = (value: unknown): value is IceConnection =>
  isObject(value) &&
  'stunServer' in value &&
  typeof value.localUsername === 'string' &&
  typeof value.localPassword === 'string' &&
  Array.isArray(value.protocols)

const isSctp = (value: unknown): value is SctpAssociation =>
  isObject(value) &&
  typeof value.localTsn === 'number' &&
  typeof value.lastSackedTsn === 'number' &&
  typeof value.advertisedRwnd === 'number' &&
  value.sackMisOrdered instanceof Set &&
  isObject(value.inboundStreams) &&
  typeof value.onSackReceived === 'function' &&
  typeof value.handleData === 'function' &&
  typeof value.stop === 'function'

const isDtls = (value: unknown): value is DtlsTransport =>
  isObject(value) && typeof value.dataReceiver === 'function' && isObject(value.onStateChange)

/** `null` when this werift is not the one this was written for. */
export function peerInternalsOf(peer: unknown): PeerInternals | null {
  if (!isObject(peer) || !isObject(peer.sctpTransport)) return null
  const { sctp, dtlsTransport } = peer.sctpTransport
  if (!isDtls(dtlsTransport) || !('iceTransport' in dtlsTransport)) return null
  const { iceTransport } = dtlsTransport
  const ice = isObject(iceTransport) ? iceTransport.connection : null
  return isIce(ice) && isSctp(sctp) ? { ice, sctp, dtls: dtlsTransport } : null
}

const isRandom = (value: unknown): boolean =>
  isObject(value) && typeof value.serialize === 'function'

/** The finished handshake, or `null` when it is not there or not shaped as expected. */
export function handshakeOf(transport: DtlsTransport): DtlsHandshake | null {
  const { dtls } = transport
  if (!isObject(dtls) || !isObject(dtls.cipher) || !isObject(dtls.dtls)) return null
  const { cipher } = dtls
  const whole =
    isRandom(cipher.localRandom) &&
    isRandom(cipher.remoteRandom) &&
    Array.isArray(dtls.dtls.sortedHandshakeCache)
  return whole ? dtls : null
}
