/** How the sound stood, for the line a view says of it. */

export interface SoundTally {
  /** Times the sound stood while it was meant to play, and how long in all and at most. */
  readonly stalls: number
  readonly stalledMs: number
  readonly longestStallMs: number
  /** Holes in the sound as it came, filled or not. */
  readonly holes: number
}

export const NO_TALLY: SoundTally = { stalls: 0, stalledMs: 0, longestStallMs: 0, holes: 0 }

export const addTallies = (one: SoundTally, other: SoundTally): SoundTally => ({
  stalls: one.stalls + other.stalls,
  stalledMs: one.stalledMs + other.stalledMs,
  longestStallMs: Math.max(one.longestStallMs, other.longestStallMs),
  holes: one.holes + other.holes,
})

/** A playhead that did not move for less was not heard to stand. */
const STALL_FROM_MS = 300

export class SoundStalls {
  private counted: SoundTally = NO_TALLY
  /** When the sound last moved. `null`: it is not meant to play since. */
  private movedAt: number | null = null
  private stoodMs = 0

  /** A frame is missing before the one that came. */
  holed(): void {
    this.counted = { ...this.counted, holes: this.counted.holes + 1 }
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
    return addTallies(this.counted, this.standing)
  }

  private get standing(): SoundTally {
    const ms = Math.round(this.stoodMs)
    if (ms < STALL_FROM_MS) return NO_TALLY
    return { stalls: 1, stalledMs: ms, longestStallMs: ms, holes: 0 }
  }

  private ends(): void {
    this.counted = this.tally
    this.stoodMs = 0
  }
}
