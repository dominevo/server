/** A picture that stands still although it should move. */
export const STALL_MS = 1_000

export interface StandingPicture {
  /** Since the last picture was drawn. */
  readonly forMs: number
  /** It was not told of before. */
  readonly isNew: boolean
}

export class StallWatch {
  private lastAt: number | null = null
  private isTold = false

  shown(now: number): void {
    this.lastAt = now
    this.isTold = false
  }

  /** The page was away, or something else explains the silence: count from here. */
  excuse(now: number): void {
    if (this.lastAt !== null) this.shown(now)
  }

  /** @returns `null` while it moves, or before the first picture. */
  check(now: number, intervalMs: number): StandingPicture | null {
    if (this.lastAt === null) return null
    const forMs = now - this.lastAt
    if (forMs <= Math.max(STALL_MS, 3 * intervalMs)) return null
    const isNew = !this.isTold
    this.isTold = true
    return { forMs, isNew }
  }
}
