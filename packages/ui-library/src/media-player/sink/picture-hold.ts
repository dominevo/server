/**
 * Sound that arrives later than its pictures needs them shown a little later. They get there by
 * playing a little slower, and go back a little faster: the picture never stands for it.
 *
 * A line that brings everything in bunches needs more than that, for the pictures as for the sound.
 * That is not gained by playing slower: a speed that changes is heard where sound is made good by
 * frames. The bunch that showed it left the playhead that far behind already, and it is left there.
 */
import { CATCH_UP_RATE, LIVE_TARGET_S } from './steering'

/** Nobody sees that. */
export const HOLD_RATE = 0.95
/** What a live picture may lose of being live for its sound. */
export const HOLD_MAX_MS = 150
/** Where the playhead may be behind the newest picture at most, for all reasons together. */
export const DELAY_MAX_MS = 800
/** The line needs so much less: only then is any of it given back. Not for every wobble. */
const LESS_FROM_MS = 150
/** So little is missing after a bunch: that much is gained by playing slower, once. */
const NEAR_MS = 150
const LIVE_TARGET_MS = LIVE_TARGET_S * 1000

export class PictureHold {
  private heldMs = 0
  /** For a line that brings its pictures in bunches. */
  private lineMs = 0
  /** Still to be gained. */
  private leftMs = 0
  private slowSince: number | null = null
  private isReturning = false

  /** Where the playhead belongs, behind the newest picture. */
  get targetS(): number {
    return Math.min(DELAY_MAX_MS, LIVE_TARGET_MS + this.heldMs + this.lineMs) / 1000
  }

  /** What it holds now, over the usual place. */
  get holdsMs(): number {
    return Math.round(this.targetS * 1000 - LIVE_TARGET_MS)
  }

  /**
   * The line was late by so much, more than once: the playhead belongs that far behind the newest
   * picture. `null`: the line is good again. Nothing moves for a rise; what is given back is caught
   * up with like any other lag.
   */
  lineNeeds(ms: number | null): void {
    const wanted = Math.max(0, Math.min(DELAY_MAX_MS, ms ?? 0) - LIVE_TARGET_MS)
    if (wanted > this.lineMs || wanted < this.lineMs - LESS_FROM_MS || wanted === 0) {
      this.lineMs = wanted
    }
  }

  /** A bunch is here. @param lagS where it left the playhead, behind the newest picture. */
  bunchOver(lagS: number): void {
    const missingMs = this.targetS * 1000 - lagS * 1000
    if (this.lineMs === 0 || this.leftMs > 0 || missingMs <= 0 || missingMs > NEAR_MS) return
    this.leftMs = missingMs
    this.isReturning = false
  }

  /** @param lagS where the playhead is now, behind the newest picture. */
  moreBy(ms: number, lagS: number): void {
    // One wish at a time: it is measured again after this one.
    if (this.leftMs > 0) return
    const roomMs = LIVE_TARGET_MS + HOLD_MAX_MS + this.lineMs - lagS * 1000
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
    if (lagS * 1000 >= LIVE_TARGET_MS + HOLD_MAX_MS + this.lineMs) this.leftMs = 0
    this.slowSince = this.leftMs > 0 ? now : null
    if (this.slowSince !== null) return HOLD_RATE
    this.isReturning &&= lagS * 1000 > LIVE_TARGET_MS + this.lineMs
    return this.isReturning ? CATCH_UP_RATE : 1
  }

  /** Something else moves the playhead. */
  interrupted(): void {
    this.slowSince = null
  }
}
