/**
 * Sound that arrives later than its pictures needs them shown a little later. They get there by
 * playing a little slower, and go back a little faster: the picture never stands for it.
 */
import { CATCH_UP_RATE, LIVE_TARGET_S } from './steering'

/** Nobody sees that. */
export const HOLD_RATE = 0.95
/** What a live picture may lose of being live for its sound. */
export const HOLD_MAX_MS = 150

export class PictureHold {
  private heldMs = 0
  /** Still to be gained. */
  private leftMs = 0
  private slowSince: number | null = null
  private isReturning = false

  /** Where the playhead belongs, behind the newest picture. */
  get targetS(): number {
    return LIVE_TARGET_S + this.heldMs / 1000
  }

  /** @param lagS where the playhead is now, behind the newest picture. */
  moreBy(ms: number, lagS: number): void {
    // One wish at a time: it is measured again after this one.
    if (this.leftMs > 0) return
    const roomMs = LIVE_TARGET_S * 1000 + HOLD_MAX_MS - lagS * 1000
    const moreMs = Math.min(ms, roomMs)
    if (moreMs <= 0) return
    this.leftMs = moreMs
    this.heldMs = Math.min(HOLD_MAX_MS, this.heldMs + moreMs)
    this.isReturning = false
  }

  letGo(): void {
    if (this.heldMs === 0) return
    this.heldMs = 0
    this.leftMs = 0
    this.isReturning = true
  }

  /** Of a picture that would play at normal speed otherwise. */
  rate(now: number, lagS: number): number {
    if (this.slowSince !== null) this.leftMs -= (now - this.slowSince) * (1 - HOLD_RATE)
    // It got there by itself: pictures came late, or many at once.
    if (lagS * 1000 >= LIVE_TARGET_S * 1000 + HOLD_MAX_MS) this.leftMs = 0
    this.slowSince = this.leftMs > 0 ? now : null
    if (this.slowSince !== null) return HOLD_RATE
    this.isReturning &&= lagS > LIVE_TARGET_S
    return this.isReturning ? CATCH_UP_RATE : 1
  }

  /** Something else moves the playhead. */
  interrupted(): void {
    this.slowSince = null
  }
}
