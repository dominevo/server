import type { MediaByeReason } from '@dominevo/types'

export type MediaCarrierKind = 'web-socket' | 'data-channel'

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
}
