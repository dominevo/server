/** Pictures and the moment they were seen may differ by this much before the clock follows. */
const FOLLOWS_OVER_MS = 100
/** A line that stood still is late for a moment, a camera whose clock runs otherwise stays so. */
const LOOKS_BACK_MS = 2_000
const STAYS_LATE_MS = 1_000

interface Arrival {
  readonly at: number
  /** What the clock of this node says when a picture of time 0 is seen. */
  readonly zeroMs: number
}

/**
 * Which time of a stream belongs to a moment of this node: the pictures carry the clock of the
 * camera, which runs a little faster or slower, and sound is placed by the clock of this node.
 */
export class PictureClock {
  private zeroMs = 0
  private arrivals: readonly Arrival[] = []

  /** A run begins, and its newest picture is being seen now. */
  begin(newestTimeMs: number, now: number): void {
    this.zeroMs = now - newestTimeMs
    this.arrivals = []
  }

  came(timeMs: number, now: number): void {
    const zeroMs = now - timeMs
    // It cannot come before it was seen: what the clock was set by had come late.
    if (zeroMs < this.zeroMs - FOLLOWS_OVER_MS) return this.begin(timeMs, now)
    const recent = this.arrivals.filter(({ at }) => now - at <= LOOKS_BACK_MS)
    this.arrivals = [...recent, { at: now, zeroMs }]
    const [oldest] = this.arrivals
    // What a line held back comes all at once, and all of it late.
    if (oldest === undefined || now - oldest.at < STAYS_LATE_MS) return
    const least = Math.min(...this.arrivals.map((arrival) => arrival.zeroMs))
    if (least - this.zeroMs > FOLLOWS_OVER_MS) this.zeroMs = least
  }

  /** What the clock of this node says when a picture of time 0 is seen: it moves in steps. */
  get zero(): number {
    return this.zeroMs
  }

  /** @param atMs a moment on the clock of this node. */
  timeOf(atMs: number): number {
    return atMs - this.zeroMs
  }

  momentOf(timeMs: number): number {
    return timeMs + this.zeroMs
  }
}
