/**
 * When a sample was spoken, by the clock of the page. A page that was busy gets what was said meanwhile
 * at once, and it is old by then; the hub plays nothing late, so it has to be told. The block that came
 * with the least delay in the last second or two is what "at once" is.
 */
const LOOKS_BACK_MS = 1_000

export class SpeechClock {
  private heardMs = 0
  /** The least delay of the second before, and of this one. */
  private before = Infinity
  private least = Infinity
  private since: number | null = null

  /**
   * A block of samples is here.
   * @param lastsMs how long it is
   * @returns when its last sample was spoken
   */
  heard(lastsMs: number, now: number): number {
    this.heardMs += lastsMs
    this.since ??= now
    // A microphone that stood still, or a clock that is slower, is not behind for ever.
    if (now - this.since >= LOOKS_BACK_MS) {
      this.before = this.least
      this.least = Infinity
      this.since = now
    }
    this.least = Math.min(this.least, now - this.heardMs)
    return Math.min(this.before, this.least) + this.heardMs
  }
}
