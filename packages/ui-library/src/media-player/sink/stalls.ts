/** A picture that stands still although it should move, counted once for each time. */
export const STALL_MS = 1_000

export class StallWatch {
  private lastAt: number | null = null
  private counted = false

  shown(now: number): void {
    this.lastAt = now
    this.counted = false
  }

  /** The page was away, or something else explains the silence: count from here. */
  excuse(now: number): void {
    if (this.lastAt !== null) this.shown(now)
  }

  /** @returns whether a stall began that was not told yet. */
  check(now: number, intervalMs: number): boolean {
    if (this.lastAt === null || this.counted) return false
    if (now - this.lastAt <= Math.max(STALL_MS, 3 * intervalMs)) return false
    this.counted = true
    return true
  }
}
