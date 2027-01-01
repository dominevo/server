import type { MediaByeReason } from '@dominevo/types'

export type MediaCarrierKind = 'web-socket' | 'data-channel'

/** What comes back on a connection, for whoever owns it. */
export interface MediaCarrierEvents {
  /** Bytes of everything sent that reached the client, as a running total. */
  confirmed(total: number): void
  text(message: string): void
  binary(message: Buffer): void
  /** The client makes the hub work without a message: a ping. */
  asked?(): void
  /** The connection is gone, or was cut here because the client did not hold its side. */
  lost(detail: string): void
}

/**
 * One connection to one page, as the session needs it: ordered, nothing lost, one message at a time.
 *
 * Whoever owns the connection also calls the session, for everything that comes back:
 * `receiveText` / `receiveBinary`, `confirmed` and `carrierLost`.
 *
 * **`confirmed` is part of the contract** (D1283). It says how many bytes of all that was handed to
 * `send` have reached the other side, as a running total, and it must come for the last byte too.
 * The carrier's own counter cannot replace it: a socket reports an empty buffer while seconds of
 * video wait in the system below it.
 *
 * The session refuses a total over what it handed out. The carrier bounds its own buffer, and ends
 * the connection (`carrierLost`) when it is full.
 */
export interface MediaCarrier {
  readonly kind: MediaCarrierKind
  /** The bytes are the carrier's to keep. Text counts as its UTF-8 bytes. */
  send(message: string | Uint8Array): void
  /**
   * The connection ends, with this reason in its close code where the carrier has one. `null`: it
   * did not take a message, so there is nothing to say and it is only to be freed.
   */
  close(reason: MediaByeReason | null): void
  /**
   * Its place is needed for another connection. `true`: the client had not answered for so long that
   * it is given up, and the connection is over now. Absent: the carrier hears of the end by itself.
   */
  giveUpIfGone?(): boolean
  /**
   * What the carrier knows of its own line at this moment, for the last line of the connection: a
   * connection that stood still says there whether the line lost packets or the client took nothing.
   */
  facts?(): Readonly<Record<string, unknown>> | null
}
