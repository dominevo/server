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

export interface PeerInternals {
  readonly ice: IceConnection
  readonly sctp: SctpAssociation
  readonly dtls: DtlsTransport
}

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

/** `null` when this werift is not the one this was written for. */
export function peerInternalsOf(peer: unknown): PeerInternals | null {
  if (!isObject(peer) || !isObject(peer.sctpTransport)) return null
  const { sctp, dtlsTransport } = peer.sctpTransport
  if (!isDtlsTransport(dtlsTransport) || !isSctp(sctp)) return null
  return { ice: dtlsTransport.iceTransport.connection, sctp, dtls: dtlsTransport }
}
