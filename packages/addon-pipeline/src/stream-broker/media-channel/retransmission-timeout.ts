import {
  CHANNEL_ANSWER_HELD_MS,
  CHANNEL_TIMEOUT_DOUBLED_MAX_MS,
  CHANNEL_TIMEOUT_MAX_MS,
  CHANNEL_TIMEOUT_MIN_MS,
} from './limits.js'
import type { ChannelSender } from './reliable-channel.js'
import type { SctpAssociation } from './werift-internals.js'

const SECOND_MS = 1_000

/**
 * Lets the sender of one data channel wait less before it sends a lost packet again (planning#1368).
 *
 * A packet that is lost, and lost again when it is sent again, comes back only when the sender's
 * timer runs out. Both ends deliver in order, so until then everything behind it stands still: a
 * line that loses one packet in a hundred did that every few seconds under a high quality, for a
 * second each time, and sound that waits a second is given up.
 *
 * Two things are ours: the floor and the doubling. Before the first round trip is measured the wait
 * is the stack's own three seconds, and stays that: how long the path is, is not known yet, and a
 * wait that runs out under a round trip closes the sender's window for nothing.
 *
 * A measure sets the wait anew: what the stack computes from the round trips (the round trip and
 * four times its variation), plus the time a client may hold an answer back, at any length up to
 * the stack's own ceiling ({@link CHANNEL_TIMEOUT_MAX_MS}), and never under
 * {@link CHANNEL_TIMEOUT_MIN_MS}. The stack's floor of a second is not kept.
 *
 * The stack measures a round trip only on a packet it sent once, and does not lengthen the wait when
 * it runs out. Where the path becomes longer than the wait at once, packets are sent again before
 * their answer and are not measured. So from the second wait in a row that runs out without a
 * measure between them, the wait is doubled. The first one is not: at home it is a packet lost
 * twice, and the one sent next should not wait twice as long, which would be most of the second
 * that sound may wait.
 *
 * Doubling stops at {@link CHANNEL_TIMEOUT_DOUBLED_MAX_MS}. A wait that runs out again and again is
 * mostly a line that is cut, not a longer path, and a packet is tried once every wait: when the line
 * is back the channel moves again within one wait, so that wait must stay well under what ends a
 * session that takes nothing. A wait that a measure made longer than that is neither doubled nor
 * shortened when it runs out. What this leaves: a path whose round trip goes over
 * {@link CHANNEL_TIMEOUT_DOUBLED_MAX_MS} at once is not followed by the doubling.
 *
 * @param unmeasured the stack took a round trip and kept none: the wait is the stack's own from
 *   here on, and the caller ends the channel.
 */
export function shortenTimeouts(
  { rtt, sender }: Pick<SctpAssociation, 'rtt' | 'sender'>,
  unmeasured: () => void,
): void {
  const measure = rtt.updateRto.bind(rtt)
  /** Waits that ran out since a round trip was measured last. */
  let inARow = 0
  rtt.updateRto = (roundTrip) => {
    measure(roundTrip)
    inARow = 0
    const { srtt, rttvar } = rtt
    if (srtt === undefined || rttvar === undefined) return unmeasured()
    // The stack's own value is the sum of the first two, held between its floor and its ceiling.
    // On a line as even as a wire that sum is the round trip itself: the answer and the end of the
    // wait would come together, so the time a client may hold an answer back is added.
    const needed = (srtt + 4 * rttvar) * SECOND_MS + CHANNEL_ANSWER_HELD_MS
    rtt.rto = Math.min(Math.max(CHANNEL_TIMEOUT_MIN_MS, needed), CHANNEL_TIMEOUT_MAX_MS) / SECOND_MS
  }
  const doubledMax = CHANNEL_TIMEOUT_DOUBLED_MAX_MS / SECOND_MS
  const expired = sender.timer3Expired.bind(sender)
  sender.timer3Expired = () => {
    inARow += 1
    // Before the stack's own handler: the timer it starts again takes this value.
    if (inARow > 1) rtt.rto = Math.max(rtt.rto, Math.min(rtt.rto * 2, doubledMax))
    expired()
  }
}

const bytes = (value: unknown): number => (typeof value === 'number' ? Math.round(value) : -1)

/**
 * Counts the timeouts of one association from now on, and reads where its sender stands. The
 * handler and the estimator are looked for when a channel is made, and a stack without them opens
 * none (`werift-internals.ts`). The three sizes are not: one the stack does not have reads -1.
 */
export function watchSender(association: SctpAssociation): () => ChannelSender {
  const { sender, rtt, outbound, congestion } = association
  const expired = sender.timer3Expired.bind(sender)
  let timeouts = 0
  sender.timer3Expired = () => {
    timeouts += 1
    expired()
  }
  return () => ({
    timeoutMs: Math.round(rtt.rto * SECOND_MS),
    timeouts,
    windowBytes: bytes(congestion?.cwnd),
    onTheWayBytes: bytes(outbound.flightSize),
    clientRoomBytes: bytes(sender.peerAdvertisedRwnd),
  })
}
