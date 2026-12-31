/** The pause after the first failed attempt; it doubles with each further one. */
export const RETRY_FIRST_PAUSE_MS = 30_000
/** The pause never grows past this. */
export const RETRY_PAUSE_MAX_MS = 30 * 60_000

/**
 * When a failing request may be tried again: a pause that doubles with each failure in a row, up to
 * a ceiling. It holds no timer; the caller asks {@link RetryPause.mayTry} when it has a reason to try.
 */
export class RetryPause {
  private failures = 0
  private retryAtMs = 0

  constructor(private readonly now: () => number = Date.now) {}

  mayTry(): boolean {
    return this.now() >= this.retryAtMs
  }

  /** The attempt failed. @returns the pause that starts now, in ms. */
  failed(): number {
    this.failures += 1
    const pauseMs = Math.min(RETRY_FIRST_PAUSE_MS * 2 ** (this.failures - 1), RETRY_PAUSE_MAX_MS)
    this.retryAtMs = this.now() + pauseMs
    return pauseMs
  }

  succeeded(): void {
    this.failures = 0
    this.retryAtMs = 0
  }
}
