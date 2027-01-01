/**
 * The line of a test of the live protocol (planning#1792), made on the hub's side of the test's own
 * carrier: what the session hands over leaves as a line of that speed would carry it, and is confirmed
 * as late as that line would. No other connection passes here.
 *
 * It is a model of an ordered carrier, not a network: what follows a lost packet waits for its second
 * sending, the losses of one message or of one window wait together, and the carrier's own slowing
 * down after a loss is not in it.
 */
import type { LiveTestLine } from '@dominevo/types'
import type { MediaCarrier } from '../media-session/index.js'
import type { SessionClock } from '../media-session/session-clock.js'

const PACKET_BYTES = 1_200
/** What a carrier takes to notice that a packet is missing, beyond the way there and back. */
const NOTICED_MS = 20
/** More sendings of one packet are not followed: a line that loses everything ends too. */
const RESENT_AT_MOST = 6

const sizeOf = (message: string | Uint8Array): number =>
  typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength

/** One direction of the line: one byte after the other, in order. */
export class ShapedLine {
  private readonly since: number
  /** When the line has taken all that was handed over. */
  private freeAt: number
  /** When the last of it is at the other side. */
  private arrivesAt = 0

  constructor(
    private readonly line: LiveTestLine,
    private readonly clock: Pick<SessionClock, 'now'>,
    private readonly random: () => number = Math.random,
  ) {
    this.since = clock.now()
    this.freeAt = this.since
  }

  get roundTripMs(): number {
    return this.line.kind === 'as-is' ? 0 : this.line.roundTripMs
  }

  /** @returns in how many ms so many bytes, handed over now, are at the other side. */
  carries(bytes: number): number {
    const now = this.clock.now()
    const from = this.open(Math.max(this.freeAt, now))
    const kbps = this.kbpsAt(from)
    const takesMs = kbps === null ? 0 : (bytes * 8) / kbps
    this.freeAt = this.open(from + takesMs)
    const alone = this.freeAt + this.resentMs(bytes) + this.roundTripMs / 2
    // In order: none is there before the one in front of it.
    this.arrivesAt = Math.max(this.arrivesAt, alone)
    return this.arrivesAt - now
  }

  /** The moment itself, or the end of the hole it falls into. */
  private open(at: number): number {
    const { line } = this
    if (line.kind !== 'hole') return at
    const from = this.since + line.afterMs
    return at >= from && at < from + line.holeMs ? from + line.holeMs : at
  }

  private kbpsAt(at: number): number | null {
    const { line } = this
    if (line.kind === 'slow') return line.kbps
    if (line.kind === 'lossy') return line.kbps ?? null
    if (line.kind !== 'dropping') return null
    return at - this.since < line.afterMs ? line.fromKbps : line.toKbps
  }

  /** The repair of a message: a round trip for each time its unluckiest packet was lost. */
  private resentMs(bytes: number): number {
    const { line } = this
    if (line.kind !== 'lossy') return 0
    const packets = Math.max(1, Math.ceil(bytes / PACKET_BYTES))
    let rounds = 0
    for (let packet = 0; packet < packets; packet += 1) {
      let lost = 0
      while (lost < RESENT_AT_MOST && this.random() * 100 < line.lossPercent) lost += 1
      rounds = Math.max(rounds, lost)
    }
    return rounds * (line.roundTripMs + NOTICED_MS)
  }
}

interface Due {
  readonly at: number
  readonly run: () => void
}

/**
 * Runs each at its moment and in the order handed over. One timer, for the first: of two timers a
 * fraction of a ms apart the later may fire first.
 */
class InOrder {
  private waiting: readonly Due[] = []
  private cancel: (() => void) | null = null
  private isRunning = false

  constructor(private readonly clock: Pick<SessionClock, 'now' | 'after'>) {}

  after(ms: number, run: () => void): void {
    this.waiting = [...this.waiting, { at: this.clock.now() + ms, run }]
    if (this.cancel === null && !this.isRunning) this.arm()
  }

  clear(): void {
    this.cancel?.()
    this.cancel = null
    this.waiting = []
  }

  private arm(): void {
    const [first] = this.waiting
    if (first === undefined) return
    this.cancel = this.clock.after(Math.max(0, first.at - this.clock.now()), () => this.drain())
  }

  private drain(): void {
    this.cancel = null
    this.isRunning = true
    // The first goes, also where its timer was a little early.
    let [due] = this.waiting
    while (due !== undefined) {
      this.waiting = this.waiting.slice(1)
      due.run()
      const [next] = this.waiting
      due = next !== undefined && next.at <= this.clock.now() ? next : undefined
    }
    this.isRunning = false
    this.arm()
  }
}

export interface ShapedCarrier {
  /** In place of the carrier, for the session of the test. */
  readonly carrier: MediaCarrier
  /**
   * In place of the session's `confirmed`, for the carrier: what really arrived is told as late as the
   * way back of the line makes it.
   */
  confirmed(total: number, tell: (total: number) => void): void
  /** In place of handing the page's `ack` to the session at once: it takes the same way back. */
  acked(hand: () => void): void
}

/** @param inner the real carrier of the test's own connection. */
export function shapeCarrier(
  inner: MediaCarrier,
  line: LiveTestLine,
  clock: SessionClock,
  random?: () => number,
): ShapedCarrier {
  if (line.kind === 'as-is') {
    return { carrier: inner, confirmed: (total, tell) => tell(total), acked: (hand) => hand() }
  }
  const shaped = new ShapedLine(line, clock, random)
  const there = new InOrder(clock)
  const back = new InOrder(clock)
  let isClosed = false
  const goesBack = (run: () => void): void => {
    if (!isClosed) back.after(shaped.roundTripMs / 2, run)
  }
  const { giveUpIfGone } = inner
  return {
    carrier: {
      kind: inner.kind,
      send: (message) => {
        if (isClosed) return
        there.after(shaped.carries(sizeOf(message)), () => inner.send(message))
      },
      close: (reason) => {
        if (isClosed && reason !== null) return
        isClosed = true
        back.clear()
        // The end goes the way of what was said before it: the goodbye arrives.
        if (reason !== null) return there.after(shaped.carries(0), () => inner.close(reason))
        there.clear()
        inner.close(reason)
      },
      ...(giveUpIfGone === undefined
        ? {}
        : {
            giveUpIfGone: () => {
              const isGone = giveUpIfGone.call(inner)
              if (isGone) {
                isClosed = true
                there.clear()
                back.clear()
              }
              return isGone
            },
          }),
    },
    confirmed: (total, tell) => goesBack(() => tell(total)),
    acked: goesBack,
  }
}
