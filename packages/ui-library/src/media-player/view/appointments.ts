/**
 * What a view does later: its next attempt, one at a time, and what a page that is away puts off until
 * it is back.
 */

/** The picture itself comes before anything beside it. */
export type Later = 'the picture' | (() => void)

export class Appointments {
  isHidden = false
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()
  /** Until the next attempt. */
  private againTimer: ReturnType<typeof setTimeout> | null = null
  /** What the page was about to open when it was found away. */
  private whenVisible: Later | null = null

  /** An attempt is waited for. */
  get isAsking(): boolean {
    return this.againTimer !== null
  }

  after(ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      run()
    }, ms)
    this.timers.add(timer)
  }

  askAgainIn(ms: number, run: () => void): void {
    this.stopAsking()
    this.againTimer = setTimeout(() => {
      this.againTimer = null
      run()
    }, ms)
  }

  stopAsking(): void {
    if (this.againTimer !== null) clearTimeout(this.againTimer)
    this.againTimer = null
    if (this.whenVisible !== 'the picture') this.whenVisible = null
  }

  /** Asked after every wait: a page that is away opens nothing. @param later when it is back. */
  isAway(later: Later): boolean {
    if (!this.isHidden) return false
    if (this.whenVisible !== 'the picture') this.whenVisible = later
    return true
  }

  /** @returns what was put off. */
  takeLater(): Later | null {
    const { whenVisible } = this
    this.whenVisible = null
    return whenVisible
  }

  close(): void {
    this.stopAsking()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
  }
}
