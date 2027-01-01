/**
 * What the data channel door needs of werift beside its public face and beside what the checks on a
 * peer need (`webrtc/peer-identity`), as structures that are CHECKED at run time: a version that no
 * longer has one of them opens no channel, instead of opening one whose bounds are not there.
 */
import {
  type DtlsTransport,
  type IceConnection,
  isDtlsTransport,
  isObject,
} from '../webrtc/peer-identity/werift-structures.js'

export interface SctpInboundStream {
  readonly reassembly: readonly unknown[]
}

export interface SctpReceiver {
  /** What the client may still have on its way to us. */
  advertisedRwnd: number
  /** Packets that came before one that is missing. */
  readonly sackMisOrdered: ReadonlySet<number>
  readonly inboundStreams: ReadonlyMap<number, SctpInboundStream>
}

export interface SctpAssociation {
  /** `localTsn`: the number the next packet of data gets. */
  readonly outbound: { readonly localTsn: number }
  /** `lastSackedTsn`: the last number up to which the client has everything. */
  readonly sender: { readonly lastSackedTsn: number }
  readonly receiver: SctpReceiver
}

/** What is sent after a SACK waits for the promise, when there is one. */
export type SackListener = () => Promise<void> | undefined

/** One association and what carries it. */
export interface SctpSocket {
  readonly association: SctpAssociation
  onSackReceived: SackListener
  /** A promise only when a part of the packet is still to be taken. */
  handleData(data: Buffer): Promise<void> | undefined
  /** Tells the client that it is over. */
  stop(): Promise<void>
}

export interface SctpTransport {
  readonly sctp: SctpSocket
  readonly dtlsTransport: DtlsTransport
  /** The stack starts over with a new association, and with it the numbers of the packets. */
  createSctpAssociation: () => void
}

export interface PeerInternals {
  readonly ice: IceConnection
  readonly sctp: SctpSocket
  readonly dtls: DtlsTransport
  readonly transport: SctpTransport
}

const isReceiver = (value: unknown): value is SctpReceiver =>
  isObject(value) &&
  typeof value.advertisedRwnd === 'number' &&
  value.sackMisOrdered instanceof Set &&
  value.inboundStreams instanceof Map

const isAssociation = (value: unknown): value is SctpAssociation =>
  isObject(value) &&
  isObject(value.outbound) &&
  typeof value.outbound.localTsn === 'number' &&
  isObject(value.sender) &&
  typeof value.sender.lastSackedTsn === 'number' &&
  isReceiver(value.receiver)

const isSctp = (value: unknown): value is SctpSocket =>
  isObject(value) &&
  isAssociation(value.association) &&
  typeof value.onSackReceived === 'function' &&
  typeof value.handleData === 'function' &&
  typeof value.stop === 'function'

const isSctpTransport = (value: unknown): value is SctpTransport =>
  isObject(value) &&
  isSctp(value.sctp) &&
  isDtlsTransport(value.dtlsTransport) &&
  typeof value.createSctpAssociation === 'function'

/** `null` when this werift is not the one this was written for. */
export function peerInternalsOf(peer: unknown): PeerInternals | null {
  const transport = isObject(peer) ? peer.sctpTransport : null
  if (!isSctpTransport(transport)) return null
  const { sctp, dtlsTransport } = transport
  return { ice: dtlsTransport.iceTransport.connection, sctp, dtls: dtlsTransport, transport }
}
