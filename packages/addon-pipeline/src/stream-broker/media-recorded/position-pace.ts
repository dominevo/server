import { POSITION_EVERY_MS } from './limits.js'

/**
 * Hands the newest position of the finger on, one in `POSITION_EVERY_MS` at most, and none sooner
 * than that after a picture was shown for the one before it. What is overtaken is not handed on.
 */
export class PositionPace<T> {
  private newest: T | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private lastAt = -Infinity

  constructor(private readonly hand: (position: T) => void) {}

  take(position: T): void {
    this.newest = position
    if (this.timer !== null) return
    const wait = this.lastAt + POSITION_EVERY_MS - performance.now()
    if (wait <= 0) this.go()
    else this.timer = setTimeout(() => this.due(), wait)
  }

  shown(): void {
    this.lastAt = performance.now()
  }

  forget(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.newest = null
  }

  private due(): void {
    this.timer = null
    const { newest } = this
    // A picture may have been shown meanwhile, and the time counts from there.
    if (newest !== null) this.take(newest)
  }

  private go(): void {
    const { newest } = this
    this.newest = null
    if (newest === null) return
    this.lastAt = performance.now()
    this.hand(newest)
  }
}
