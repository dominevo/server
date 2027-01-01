/** How the sound stood, for the line a view says of it. */

export interface SoundTally {
  /** Times the sound stood while it was meant to play, and how long in all and at most. */
  readonly stalls: number
  readonly stalledMs: number
  readonly longestStallMs: number
  /** Holes in the sound as it came, filled or not, and how much was missing in all and at most. */
  readonly holes: number
  readonly holeMs: number
  readonly longestHoleMs: number
  /**
   * Times nothing came out after the first sound did, whatever the reason: a stall, a picture that
   * stood, a start that took its time. What a person hears as sound that goes on and off.
   */
  readonly quiets: number
  readonly quietMs: number
  readonly longestQuietMs: number
}

export const NO_TALLY: SoundTally = {
  stalls: 0,
  stalledMs: 0,
  longestStallMs: 0,
  holes: 0,
  holeMs: 0,
  longestHoleMs: 0,
  quiets: 0,
  quietMs: 0,
  longestQuietMs: 0,
}

export const addTallies = (one: SoundTally, other: SoundTally): SoundTally => ({
  stalls: one.stalls + other.stalls,
  stalledMs: one.stalledMs + other.stalledMs,
  longestStallMs: Math.max(one.longestStallMs, other.longestStallMs),
  holes: one.holes + other.holes,
  holeMs: one.holeMs + other.holeMs,
  longestHoleMs: Math.max(one.longestHoleMs, other.longestHoleMs),
  quiets: one.quiets + other.quiets,
  quietMs: one.quietMs + other.quietMs,
  longestQuietMs: Math.max(one.longestQuietMs, other.longestQuietMs),
})

/** A playhead that did not move for less was not heard to stand. */
const STALL_FROM_MS = 300
/** Shorter than two looks at the playhead: it may only have been asked early. */
const QUIET_FROM_MS = 150

export class SoundStalls {
  private counted: SoundTally = NO_TALLY
  /** When the sound last moved. `null`: it is not meant to play since. */
  private movedAt: number | null = null
  private stoodMs = 0
  /** When sound last came out. `null`: none did yet. */
  private heardAt: number | null = null
  private quietForMs = 0

  /** So much is missing before the frame that came. */
  holed(ms: number): void {
    const { holes, holeMs, longestHoleMs } = this.counted
    const missing = Math.round(ms)
    this.counted = {
      ...this.counted,
      holes: holes + 1,
      holeMs: holeMs + missing,
      longestHoleMs: Math.max(longestHoleMs, missing),
    }
  }

  /** Sound comes out, or does not, meant or not. */
  hears(isMoving: boolean, now: number): void {
    if (!isMoving) {
      if (this.heardAt !== null) this.quietForMs = now - this.heardAt
      return
    }
    this.counted = addTallies(this.counted, this.quiet)
    this.quietForMs = 0
    this.heardAt = now
  }

  /** The sound is meant to play, and moved since it was asked last, or did not. */
  sees(isMoving: boolean, now: number): void {
    if (isMoving) {
      this.ends()
      this.movedAt = now
    } else if (this.movedAt !== null) this.stoodMs = now - this.movedAt
  }

  /** It stops on purpose, or nobody can tell: what it stood until now counts. */
  excuses(): void {
    this.ends()
    this.movedAt = null
  }

  get tally(): SoundTally {
    return addTallies(addTallies(this.counted, this.standing), this.quiet)
  }

  private get quiet(): SoundTally {
    const ms = Math.round(this.quietForMs)
    if (ms < QUIET_FROM_MS) return NO_TALLY
    return { ...NO_TALLY, quiets: 1, quietMs: ms, longestQuietMs: ms }
  }

  private get standing(): SoundTally {
    const ms = Math.round(this.stoodMs)
    if (ms < STALL_FROM_MS) return NO_TALLY
    return { ...NO_TALLY, stalls: 1, stalledMs: ms, longestStallMs: ms }
  }

  private ends(): void {
    this.counted = addTallies(this.counted, this.standing)
    this.stoodMs = 0
  }
}
