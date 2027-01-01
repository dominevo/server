/**
 * The line of a test of the live protocol (planning#1792), made on the hub's side of the test's own
 * carrier: what the session hands over leaves as a line of that speed would carry it, and is confirmed
 * as late as that line would. No other connection passes here.
 *
 * It is a model of an ordered carrier, not a network: a lost packet costs the wait for its second
 * sending, and the carrier's own slowing down after a loss is not in it.
 */
import type { LiveTestLine } from '@dominevo/types'
import type { MediaCarrier } from '../media-session/index.js'
import type { SessionClock } from '../media-session/session-clock.js'

const PACKET_BYTES = 1_200
/** What a carrier takes to notice that a packet is missing, beyond the way there and back. */
const NOTICED_MS = 20

const sizeOf = (message: string | Uint8Array): number =>
  typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength

/** One direction of the line: one byte after the other, in order. */
export class ShapedLine {
  private readonly since: number
  private freeAt: number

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
    this.freeAt = this.open(from + takesMs) + this.resentMs(bytes)
    return this.freeAt + this.roundTripMs / 2 - now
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

  /** What the packets of a message that were lost cost all that follows. */
  private resentMs(bytes: number): number {
    const { line } = this
    if (line.kind !== 'lossy') return 0
    const packets = Math.max(1, Math.ceil(bytes / PACKET_BYTES))
    let lost = 0
    for (let packet = 0; packet < packets; packet += 1) {
      if (this.random() * 100 < line.lossPercent) lost += 1
    }
    return lost * (line.roundTripMs + NOTICED_MS)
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
}

/** @param inner the real carrier of the test's own connection. */
export function shapeCarrier(
  inner: MediaCarrier,
  line: LiveTestLine,
  clock: SessionClock,
  random?: () => number,
): ShapedCarrier {
  if (line.kind === 'as-is') return { carrier: inner, confirmed: (total, tell) => tell(total) }
  const shaped = new ShapedLine(line, clock, random)
  let isClosed = false
  const { giveUpIfGone } = inner
  return {
    carrier: {
      kind: inner.kind,
      send: (message) => {
        clock.after(shaped.carries(sizeOf(message)), () => {
          if (!isClosed) inner.send(message)
        })
      },
      close: (reason) => {
        isClosed = true
        inner.close(reason)
      },
      ...(giveUpIfGone === undefined ? {} : { giveUpIfGone: () => giveUpIfGone.call(inner) }),
    },
    confirmed: (total, tell) => {
      clock.after(shaped.roundTripMs / 2, () => {
        if (!isClosed) tell(total)
      })
    },
  }
}
