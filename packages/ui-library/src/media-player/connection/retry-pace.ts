/** How long to wait before the next attempt: at once, then longer and longer, up to a limit. */
const FIRST_PAUSE_MS = 1_000
export const PAUSE_MAX_MS = 30_000
/** What went well for so long starts from the beginning when it fails. */
export const STEADY_MS = 30_000
/** Pages that lost the same hub do not all come back in the same moment. */
const SPREAD = 0.3

export class RetryPace {
  private failures = 0
  constructor(private readonly random: () => number = Math.random) {}

  /** One more failure. @returns the pause before the next attempt, never shorter than `leastMs`. */
  next(leastMs = 0): number {
    const before = this.failures
    this.failures += 1
    const full = before === 0 ? 0 : Math.min(PAUSE_MAX_MS, FIRST_PAUSE_MS * 2 ** (before - 1))
    const spread = SPREAD * this.random()
    return Math.round(Math.max(full * (1 - spread), leastMs * (1 + spread)))
  }

  reset(): void {
    this.failures = 0
  }
}
