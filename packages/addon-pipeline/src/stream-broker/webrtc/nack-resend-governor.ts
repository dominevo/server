/**
 * Decides which packets of a generic NACK are worth sending again (planning#1346).
 *
 * werift re-sends every listed packet still in its history, each time it is
 * listed. A receiver that is losing packets lists everything it still misses,
 * ten times a second, so on a congested path the answer to loss was more than ten
 * times the live rate, and the session never recovered.
 *
 * The library keeps doing the re-sending: `governNackResends` only shortens the list
 * it is given, so there is one re-send path and it lives in this addon's bundle.
 */
import type { WeriftRtcpPacket, WeriftRtpPacket, WeriftRtpSender } from './werift-types.js'

/**
 * A packet asked for again sooner than this was asked for before the previous copy
 * could arrive. The RTT is not known here (the receivers in question report 0), and
 * a receiver that NACKs on a 100 ms cadence must not lose every other request to
 * timer jitter, hence a little under it.
 */
export const NACK_RESEND_MIN_INTERVAL_MS = 90
/** Copies of one packet beyond the original. */
export const NACK_RESEND_MAX_PER_PACKET = 4
/**
 * Re-sends a live packet pays for. The heaviest healthy session measured asked for
 * 5 % of what it was sent, so ordinary loss never meets this limit.
 */
export const NACK_BUDGET_PER_LIVE_PACKET = 0.25
/** Re-sends available at once: one whole keyframe (110 to 136 packets) and a little more. */
export const NACK_BUDGET_BURST = 150
/**
 * How many sent packets of a sender the library keeps for a NACK. Its own default is
 * 128, a quarter of a second of a 4K keyframe burst; the peer connection is made with
 * this (`retransmissionHistory`), so a late NACK can still be served.
 */
export const NACK_HISTORY_PACKETS = 4096

export interface NackSuppressed {
  /** Asked for again before the previous copy could arrive. */
  readonly interval: number
  /** Already sent the maximum number of times. */
  readonly count: number
  /** No budget left for it; newer packets went first. */
  readonly budget: number
  /** Budget short, and a newer keyframe has already gone out. */
  readonly stale: number
  /** No longer in the sender's history, or never sent. */
  readonly unavailable: number
}

export interface NackDecision {
  readonly requested: number
  readonly granted: readonly number[]
  readonly suppressed: NackSuppressed
}

export interface SentVideoPacket {
  /** The sequence number on the wire. */
  readonly seq: number
  readonly rtpTs: number
  readonly marker: boolean
  readonly keyframe: boolean
  /** False for a cached keyframe sent again: it earns no budget. */
  readonly live: boolean
}

export interface NackResendGovernorOptions {
  readonly now: () => number
  /**
   * Hold the session to the budget. The interval and the count are safe for every
   * receiver; a viewer coming back from an outage may rightly need more than a budget
   * allows, so only the consumer that showed the storm has one.
   */
  readonly budgeted: boolean
  /** Whether the library can still send this packet again (`senderHistoryHolds`). */
  readonly holds: (seq: number) => boolean
}

interface Attempts {
  readonly count: number
  readonly lastAt: number
}

export class NackResendGovernor {
  private readonly now: () => number
  private readonly budgeted: boolean
  private readonly attempts = new Map<number, Attempts>()
  private readonly holds: (seq: number) => boolean
  private latestSeq: number | null = null
  private tokens = NACK_BUDGET_BURST
  private openKeyframe: { readonly rtpTs: number; readonly firstSeq: number } | null = null
  /** First packet of the newest keyframe whose last packet has gone out. */
  private keyframeSeq: number | null = null

  constructor(options: NackResendGovernorOptions) {
    this.now = options.now
    this.budgeted = options.budgeted
    this.holds = options.holds
  }

  /** One packet put on the wire for the first time. */
  onPacketSent(packet: SentVideoPacket): void {
    const { seq } = packet
    this.latestSeq = seq
    // The number is new again, and the one that just left the history is forgotten.
    this.attempts.delete(seq)
    this.attempts.delete((seq - NACK_HISTORY_PACKETS) & 0xffff)
    if (packet.live) {
      this.tokens = Math.min(NACK_BUDGET_BURST, this.tokens + NACK_BUDGET_PER_LIVE_PACKET)
    }
    if (!packet.keyframe) return
    if (this.openKeyframe?.rtpTs !== packet.rtpTs) {
      this.openKeyframe = { rtpTs: packet.rtpTs, firstSeq: seq }
    }
    if (packet.marker) this.keyframeSeq = this.openKeyframe.firstSeq
  }

  /** Which of the packets a NACK lists go out again. */
  decide(lost: readonly number[]): NackDecision {
    const now = this.now()
    let interval = 0
    let count = 0
    let unavailable = 0
    const eligible: number[] = []
    // The library's NACK parser lets a number run past 65535 at the wrap.
    for (const seq of new Set(lost.map((s) => s & 0xffff))) {
      const before = this.attempts.get(seq)
      if (!this.holds(seq)) unavailable += 1
      else if (before === undefined) eligible.push(seq)
      else if (before.count >= NACK_RESEND_MAX_PER_PACKET) count += 1
      else if (now - before.lastAt < NACK_RESEND_MIN_INTERVAL_MS) interval += 1
      else eligible.push(seq)
    }
    const { granted, stale } = this.withinBudget(eligible)
    for (const seq of granted) {
      this.attempts.set(seq, { count: (this.attempts.get(seq)?.count ?? 0) + 1, lastAt: now })
    }
    return {
      requested: lost.length,
      granted,
      suppressed: {
        interval,
        count,
        stale,
        unavailable,
        budget: eligible.length - stale - granted.length,
      },
    }
  }

  private withinBudget(eligible: readonly number[]): {
    readonly granted: readonly number[]
    readonly stale: number
  } {
    if (!this.budgeted) return { granted: eligible, stale: 0 }
    if (eligible.length <= this.tokens) {
      this.tokens -= eligible.length
      return { granted: eligible, stale: 0 }
    }
    // Short: nothing from before the newest keyframe, then the newest packets first.
    const useful = eligible.filter((seq) => !this.beforeKeyframe(seq))
    const room = Math.floor(this.tokens)
    const chosen = new Set(useful.toSorted((a, b) => this.age(a) - this.age(b)).slice(0, room))
    this.tokens -= chosen.size
    return {
      granted: useful.filter((seq) => chosen.has(seq)),
      stale: eligible.length - useful.length,
    }
  }

  /**
   * How far `seq` lies behind the last packet sent. Negative when it is ahead: a
   * source-RTP replay goes back to the keyframe's own numbers.
   */
  private age(seq: number): number {
    if (this.latestSeq === null) return 0
    const behind = (this.latestSeq - seq) & 0xffff
    return behind < 0x8000 ? behind : behind - 0x10000
  }

  private beforeKeyframe(seq: number): boolean {
    return this.keyframeSeq !== null && this.age(seq) > this.age(this.keyframeSeq)
  }
}

/**
 * What the library's history holds right now. Read from the history itself: a rebase
 * (`replaceRTP`) empties it, and a packet granted after that would be counted and
 * charged while nothing goes out.
 */
export function senderHistoryHolds(sender: WeriftRtpSender, seq: number): boolean {
  const history = sender.retransmissionHistory
  // Not exposed by this werift: leave the verdict to the library's own lookup.
  if (history === undefined) return true
  return history.peek(seq) !== undefined
}

/** Every packet the library keeps of this sender, for the memory probe. Empty when it shows none. */
export function* keptForNack(
  sender: WeriftRtpSender | null | undefined,
): Generator<WeriftRtpPacket> {
  const entries = sender?.retransmissionHistory?.entries
  if (!(entries instanceof Map)) return
  for (const entry of entries.values()) yield entry.packet
}

const RTCP_TRANSPORT_FEEDBACK = 205
const FMT_GENERIC_NACK = 1

/**
 * Put the governor in front of the library's NACK handler. The library then re-sends
 * the granted packets and nothing else. False when this werift has no handler to
 * govern: the caller says so in the log.
 */
export function governNackResends(
  sender: WeriftRtpSender,
  governor: NackResendGovernor,
  onDecision: (decision: NackDecision) => void,
): boolean {
  const handle = sender.handleRtcpPacket
  if (handle === undefined) return false
  sender.handleRtcpPacket = (packet: WeriftRtcpPacket, ...rest: readonly unknown[]): void => {
    const { feedback } = packet
    if (
      packet.type !== RTCP_TRANSPORT_FEEDBACK ||
      feedback?.count !== FMT_GENERIC_NACK ||
      feedback.lost === undefined
    ) {
      handle.call(sender, packet, ...rest)
      return
    }
    const decision = governor.decide(feedback.lost)
    onDecision(decision)
    handle.call(sender, { ...packet, feedback: { ...feedback, lost: decision.granted } }, ...rest)
  }
  return true
}
