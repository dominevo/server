/** The end of a recording that the hub has told, while its last pictures are not on the screen yet. */

/** A picture that is here, and was never drawn: the end is told all the same. */
const END_LATE_MS = 1_000

export class LateEnd {
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly ends: () => void) {}

  /** Also when its time is up, until somebody stops it. */
  get isWaiting(): boolean {
    return this.timer !== null
  }

  waits(bufferMs: number): void {
    this.stop()
    this.timer = setTimeout(() => this.ends(), bufferMs + END_LATE_MS)
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
