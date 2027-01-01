import {
  CARRIER_WAITING_MAX_BYTES,
  CARRIER_WAITING_MAX_MS,
  LINK_CAPACITY_MAX_BYTES,
  PIECE_BYTES,
} from './limits.js'

/** One message on its way. */
interface Handed {
  /** Total bytes handed over up to and including this message. */
  readonly end: number
  readonly bytes: number
  readonly at: number
  /** Nothing was on its way when it left, so its round trip has no queue of ours in it. */
  readonly alone: boolean
}

/** The two ends of a measurement: when it was confirmed, when it had left, what had arrived by then. */
interface Mark {
  readonly at: number
  readonly leftAt: number
  readonly total: number
}

/** How much a new measurement moves the speed: a few of them follow a link that changed. */
const SPEED_SAMPLE_WEIGHT = 0.3
/** Shorter than this, a few confirmations that come together look like a fast link. */
const SPEED_SAMPLE_MIN_MS = 3
const SPEED_SAMPLE_MIN_BYTES = 2 * PIECE_BYTES

/** Every round trip was over what our own queue explains for this long: ask the path itself. */
const SLOWER_FOR_MS = 300
/** To ask, the connection stands still for its queue and a round trip: not more often than this... */
const ASK_EVERY_MS = 2_000
/** ...nor than this many of the round trips it knows. */
const ASK_EVERY_ROUND_TRIPS = 20
/** The two pieces that may always wait can explain it too, unless the path grew under them. */
const ASK_IN_DOUBT_EVERY_MS = 30_000

/**
 * How much of what was handed to the carrier is WAITING, as opposed to travelling (D1283).
 *
 * What is not confirmed is both. A path of 50 ms at 20 Mbit/s holds 125 KB that wait for nothing;
 * to count them as a queue would halve the speed of a distant viewer. The path's content is the
 * speed of the link times the round trip of the path, and only what is over it is a queue.
 *
 * **The round trip** is the shortest one seen. It grows only on the word of a message that left
 * ALONE: every other round trip may contain our own queue, and the queue would grow by its own
 * measure. And only on the word of two of them in a row, the shorter of which is believed: on a
 * line that loses packets one answer is late because its message was sent again, and a path taken
 * for longer lets more wait under the wire, which keeps every later round trip long. When all of
 * them stay longer than that queue explains, the meter lets the connection run empty once and asks
 * with the next message: the path grew, or the link became slower. On a slow link the two pieces
 * that may always wait explain a growth as well as the path does: there it asks too, but rarely,
 * because a growth missed for good also makes the speed read too low.
 *
 * **The speed** is how fast confirmations follow each other while something waits. When messages
 * left no faster than they arrived, that is our own pace, not the link's: it can prove the link
 * faster than thought, never slower.
 */
export class LinkMeter {
  private totalHanded = 0
  private totalConfirmed = 0
  private readonly onTheWay: Handed[] = []
  private roundTripMs: number | null = null
  /** Round trips are over the limit of the queue since then... */
  private slowerSince: number | null = null
  /** ...and over the time of two pieces too: nothing of ours explains them. */
  private unexplainedSince: number | null = null
  /** Nothing more is handed over until everything arrived. */
  private emptying = false
  /** What a message that left alone took, longer than the path: not believed on its own word. */
  private lateOnce: number | null = null
  private askedAt = -Infinity
  private sampleFrom: Mark | null = null
  /** Bytes per ms, `null` until the link was seen busy. */
  private speed: number | null = null

  /** Total bytes handed over so far: a position in the connection. */
  get handedBytes(): number {
    return this.totalHanded
  }

  get unconfirmedBytes(): number {
    return this.totalHanded - this.totalConfirmed
  }

  /** The round trip of the path in ms, `null` before anything arrived. */
  get roundTrip(): number | null {
    return this.roundTripMs
  }

  /** What waits before the wire. Everything unconfirmed, until the link was seen busy. */
  get waitingBytes(): number {
    const travelling = (this.speed ?? 0) * (this.roundTripMs ?? 0)
    return Math.max(0, this.unconfirmedBytes - Math.min(LINK_CAPACITY_MAX_BYTES, travelling))
  }

  /** Whether one more piece keeps what waits under the limits. */
  get hasRoom(): boolean {
    if (this.emptying && this.unconfirmedBytes > 0) return false
    const inTime =
      this.speed === null
        ? CARRIER_WAITING_MAX_BYTES
        : Math.max(2 * PIECE_BYTES, this.speed * CARRIER_WAITING_MAX_MS)
    return this.waitingBytes + PIECE_BYTES <= Math.min(CARRIER_WAITING_MAX_BYTES, inTime)
  }

  hasArrived(position: number): boolean {
    return position <= this.totalConfirmed
  }

  handed(bytes: number, now: number): void {
    const alone = this.unconfirmedBytes === 0
    if (alone) this.emptying = false
    this.totalHanded += bytes
    this.onTheWay.push({ end: this.totalHanded, bytes, at: now, alone })
  }

  /**
   * @returns whether anything new arrived. A total that steps back, or that says more arrived than
   * was handed over, is not believed at all: whoever reports it is wrong about the rest too.
   */
  confirmed(total: number, now: number): boolean {
    if (!(total > this.totalConfirmed && total <= this.totalHanded)) return false
    this.totalConfirmed = total
    let newest: Handed | undefined
    while (this.onTheWay[0] !== undefined && this.onTheWay[0].end <= total) {
      newest = this.onTheWay.shift()
      if (newest?.alone === true) this.pathAnswered(newest, now)
    }
    if (newest !== undefined) {
      this.watchRoundTrip(now - newest.at, now)
      this.measure({ at: now, leftAt: newest.at, total })
    }
    return true
  }

  private pathAnswered({ at, bytes }: Handed, now: number): void {
    // Without the time its own bytes took: that is speed, not distance.
    const took = now - at - (this.speed === null ? 0 : bytes / this.speed)
    if (took <= (this.roundTripMs ?? Infinity) + CARRIER_WAITING_MAX_MS) {
      this.lateOnce = null
      return
    }
    if (this.lateOnce === null) {
      // It may have been sent twice on its way: the connection runs empty, and the next one says.
      this.lateOnce = took
      this.emptying = true
      return
    }
    this.roundTripMs = Math.min(took, this.lateOnce)
    this.lateOnce = null
    this.slowerSince = null
    this.unexplainedSince = null
  }

  private watchRoundTrip(took: number, now: number): void {
    this.roundTripMs = Math.min(this.roundTripMs ?? took, took)
    const longerMs = took - this.roundTripMs
    // Not seen busy: what waits is all that was handed over, and its time is not known.
    const twoPiecesMs = this.speed === null ? Infinity : (2 * PIECE_BYTES) / this.speed
    const slower = this.speed !== null && longerMs > CARRIER_WAITING_MAX_MS
    this.slowerSince = slower ? (this.slowerSince ?? now) : null
    const unexplained = slower && longerMs > twoPiecesMs
    this.unexplainedSince = unexplained ? (this.unexplainedSince ?? now) : null
    const often = Math.max(ASK_EVERY_MS, ASK_EVERY_ROUND_TRIPS * this.roundTripMs)
    const due =
      this.mayAsk(this.unexplainedSince, often, now) ||
      this.mayAsk(this.slowerSince, Math.max(ASK_IN_DOUBT_EVERY_MS, often), now)
    if (!due) return
    this.emptying = true
    this.askedAt = now
  }

  private mayAsk(since: number | null, every: number, now: number): boolean {
    return since !== null && now - since >= SLOWER_FOR_MS && now - this.askedAt >= every
  }

  private measure(here: Mark): void {
    const from = this.sampleFrom
    if (from === null || here.leftAt >= from.at) {
      // It left when the sample began or later: the link may have been idle in between.
      this.sampleFrom = here
      return
    }
    const arrivedIn = here.at - from.at
    const leftIn = here.leftAt - from.leftAt
    const bytes = here.total - from.total
    if (arrivedIn < SPEED_SAMPLE_MIN_MS || bytes < SPEED_SAMPLE_MIN_BYTES) return
    this.sampleFrom = here
    // Confirmations that come together after a pause say nothing about the link: they left apart.
    const sample = bytes / Math.max(arrivedIn, leftIn)
    const ourPace = leftIn >= arrivedIn
    if (this.speed === null) this.speed = sample
    else if (sample > this.speed || !ourPace) {
      this.speed += (sample - this.speed) * SPEED_SAMPLE_WEIGHT
    }
  }
}
