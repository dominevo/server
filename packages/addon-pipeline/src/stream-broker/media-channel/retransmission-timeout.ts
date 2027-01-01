import { CHANNEL_TIMEOUT_FIRST_MS, CHANNEL_TIMEOUT_MIN_MS } from './limits.js'
import type { ChannelSender } from './reliable-channel.js'
import type { SctpAssociation, SctpRoundTrip } from './werift-internals.js'

const SECOND_MS = 1_000

/**
 * Lets the sender of one data channel wait less before it sends a lost packet again (planning#1368).
 *
 * A packet that is lost, and lost again when it is sent again, comes back only when the sender's
 * timer runs out. Both ends deliver in order, so until then everything behind it stands still: a
 * line that loses one packet in a hundred did that every few seconds under a high quality, for a
 * second each time, and sound that waits a second is given up.
 *
 * Only the floor and the first value are ours. What the stack measures on a long path is kept: the
 * timeout is what it computes from the round trips, and never under {@link CHANNEL_TIMEOUT_MIN_MS}.
 */
export function shortenTimeouts(rtt: SctpRoundTrip): void {
  const measure = rtt.updateRto.bind(rtt)
  rtt.rto = Math.min(rtt.rto, CHANNEL_TIMEOUT_FIRST_MS / SECOND_MS)
  rtt.updateRto = (roundTrip) => {
    measure(roundTrip)
    const { srtt, rttvar } = rtt
    if (srtt === undefined || rttvar === undefined) return
    // The stack's own value is this sum, held between its floor and its ceiling.
    const computed = Math.max(CHANNEL_TIMEOUT_MIN_MS / SECOND_MS, srtt + 4 * rttvar)
    rtt.rto = Math.min(rtt.rto, computed)
  }
}

const bytes = (value: unknown): number => (typeof value === 'number' ? Math.round(value) : -1)

/**
 * Counts the timeouts of one association from now on, and reads where its sender stands. A number
 * the stack does not have is -1: the line of a connection that ended is not worth refusing one for.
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
