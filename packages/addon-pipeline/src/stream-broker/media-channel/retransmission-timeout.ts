import { CHANNEL_ANSWER_HELD_MS, CHANNEL_TIMEOUT_MAX_MS, CHANNEL_TIMEOUT_MIN_MS } from './limits.js'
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
 * is the stack's own three seconds: how long the path is, is not known yet, and a wait that runs out
 * under a round trip closes the sender's window for nothing.
 *
 * The stack measures a round trip only on a packet it sent once, and does not lengthen the wait when
 * it runs out. Where the path becomes longer than the wait, every packet would be sent again before
 * its answer, none would be measured, and the wait would stay too short for good. So a wait that runs
 * out again before a round trip was measured is doubled, each time, up to
 * {@link CHANNEL_TIMEOUT_MAX_MS}: once it is longer than the round trip a packet is answered before
 * it is sent again, and that measure sets the wait anew. The first one that runs out is not doubled:
 * at home it is a packet lost twice, and the one sent next should not wait twice as long, which
 * would be most of the second that sound may wait. The new
 * value is what the stack computes from the round trips, with its floor of a second replaced by
 * {@link CHANNEL_TIMEOUT_MIN_MS} and by the round trip plus the time a client may hold an answer back.
 */
export function shortenTimeouts({ rtt, sender }: Pick<SctpAssociation, 'rtt' | 'sender'>): void {
  const measure = rtt.updateRto.bind(rtt)
  /** Waits that ran out since a round trip was measured last. */
  let inARow = 0
  rtt.updateRto = (roundTrip) => {
    measure(roundTrip)
    inARow = 0
    const { srtt, rttvar } = rtt
    if (srtt === undefined || rttvar === undefined) return
    // The stack's own value is the sum of the first two, held between its floor and its ceiling.
    // On a line as even as a wire that sum is the round trip itself: the answer and the end of the
    // wait would come together, so the time a client may hold an answer back is added.
    const needed = (srtt + 4 * rttvar) * SECOND_MS + CHANNEL_ANSWER_HELD_MS
    rtt.rto = Math.min(rtt.rto, Math.max(CHANNEL_TIMEOUT_MIN_MS, needed) / SECOND_MS)
  }
  const expired = sender.timer3Expired.bind(sender)
  sender.timer3Expired = () => {
    inARow += 1
    // Before the stack's own handler: the timer it starts again takes this value.
    if (inARow > 1) rtt.rto = Math.min(rtt.rto * 2, CHANNEL_TIMEOUT_MAX_MS / SECOND_MS)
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
