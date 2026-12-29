/** Why a stream shows no new picture until the next keyframe. */
export type StandStillReason =
  | 'page behind'
  | 'too heavy'
  | 'burst too slow'
  | 'burst too big'
  | 'unreadable picture'

/** Pictures left out since the last one that was sent. */
export interface Hole {
  readonly pictures: number
  readonly durationMs: number
}
const NO_HOLE: Hole = { pictures: 0, durationMs: 0 }

export interface StoodStill {
  readonly reason: StandStillReason
  readonly stoodStillMs: number
}

/**
 * The times a stream stood still, and the pictures it left out meanwhile. A camera with a keyframe
 * every 20 s stands still for as long, and that must not look like a picture that works.
 */
export class StandStill {
  private current: { readonly reason: StandStillReason; readonly since: number } | null = null
  private left: Hole = NO_HOLE
  private times = 0
  private longestMs = 0
  private lastReason: StandStillReason | null = null
  private writtenMs = 0

  get on(): boolean {
    return this.current !== null
  }

  /** Why it stands still now. */
  get reason(): StandStillReason | null {
    return this.current?.reason ?? null
  }

  get hole(): Hole {
    return this.left
  }

  /** @returns `false` when it stood still already: the first reason stays. */
  begin(reason: StandStillReason, now: number): boolean {
    if (this.current !== null) return false
    this.current = { reason, since: now }
    this.times += 1
    this.lastReason = reason
    return true
  }

  leaveOut(pictures: readonly { readonly durationMs: number }[]): void {
    this.left = pictures.reduce<Hole>(
      (hole, { durationMs }) => ({
        pictures: hole.pictures + 1,
        durationMs: hole.durationMs + durationMs,
      }),
      this.left,
    )
  }

  forgetHole(): void {
    this.left = NO_HOLE
  }

  /**
   * It goes on. @returns what to write in the log: the first time, and one that lasted twice as long
   * as those written before. A link that is always too slow does this every few seconds.
   */
  end(now: number): StoodStill | null {
    if (this.current === null) return null
    const { reason, since } = this.current
    const stoodStillMs = Math.round(now - since)
    this.current = null
    this.longestMs = Math.max(this.longestMs, stoodStillMs)
    if (this.writtenMs > 0 && stoodStillMs < this.writtenMs * 2) return null
    this.writtenMs = Math.max(1, stoodStillMs)
    return { reason, stoodStillMs }
  }

  /** For the line of the stream's end, the time it is standing still now included. */
  facts(now: number): Readonly<Record<string, unknown>> {
    const nowMs = this.current === null ? 0 : Math.round(now - this.current.since)
    return {
      stoodStill: this.times,
      stoodStillLongestMs: Math.max(this.longestMs, nowMs),
      stoodStillReason: this.lastReason,
    }
  }
}
