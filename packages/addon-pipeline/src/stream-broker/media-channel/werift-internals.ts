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

/** How long the sender waits for an answer before it sends again. Times are in seconds. */
export interface SctpRoundTrip {
  /** The timeout a timer that starts now is given. */
  rto: number
  /** The round trip and how much it varies: numbers once one was measured, there before. */
  readonly srtt: number | undefined
  readonly rttvar: number | undefined
  /** Takes one measured round trip and sets `rto` from it. */
  updateRto: (roundTrip: number) => void
}

export interface SctpAssociation {
  /** `localTsn`: the number the next packet of data gets. `flightSize`: bytes not acknowledged. */
  readonly outbound: { readonly localTsn: number; readonly flightSize?: unknown }
  /**
   * `lastSackedTsn`: the last number up to which the client has everything. `timer3Expired`: called
   * by the stack when the wait for an acknowledgement ran out.
   */
  readonly sender: {
    readonly lastSackedTsn: number
    readonly peerAdvertisedRwnd?: unknown
    timer3Expired: () => void
  }
  /** `cwnd`: what the sender lets itself have on the way. */
  readonly congestion?: { readonly cwnd?: unknown }
  readonly receiver: SctpReceiver
  readonly rtt: SctpRoundTrip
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

const isMeasure = (value: unknown): value is number | undefined =>
  value === undefined || typeof value === 'number'

/** The two measures are asked for by name: a stack that keeps them elsewhere has neither. */
const isRoundTrip = (value: unknown): value is SctpRoundTrip =>
  isObject(value) &&
  typeof value.rto === 'number' &&
  typeof value.updateRto === 'function' &&
  'srtt' in value &&
  isMeasure(value.srtt) &&
  'rttvar' in value &&
  isMeasure(value.rttvar)

const isAssociation = (value: unknown): value is SctpAssociation =>
  isObject(value) &&
  isRoundTrip(value.rtt) &&
  isObject(value.outbound) &&
  typeof value.outbound.localTsn === 'number' &&
  isObject(value.sender) &&
  typeof value.sender.lastSackedTsn === 'number' &&
  typeof value.sender.timer3Expired === 'function' &&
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
