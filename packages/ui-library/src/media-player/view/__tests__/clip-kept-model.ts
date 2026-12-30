/**
 * What the hub still has of a clip that its camera streams, by the rules of `recorded/clip-kept-media.ts` of
 * the pipeline addon. It keeps from a keyframe on, and lets something go only when it hands over another
 * keyframe: so it has up to one whole stretch between keyframes more than the three seconds, and the
 * page does not know how long that stretch is.
 */

/** In the time of who watches: at 2x it is twice as much of the clip. */
export const KEPT_MS = 3_000

export class ClipKeptModel {
  /** The first moment that is still there. */
  fromMs = 0
  private speed = 1
  private newestMs = -Infinity
  /** Since here it plays slower than `speed`: the page is still behind by what it had of the faster clip. */
  private slowerSinceMs: number | null = null

  constructor(private readonly gopMs: number) {}

  keyframeOf(atMs: number): number {
    return Math.floor(atMs / this.gopMs) * this.gopMs
  }

  /** A run hands over from the keyframe before a position up to it, and nothing before that is left. */
  begins(atMs: number, pictureMs: number, rate: number): void {
    this.fromMs = this.keyframeOf(atMs)
    for (let ms = this.fromMs; ms <= atMs; ms += pictureMs) this.takes(ms, rate)
  }

  /** @param rate 0 while it stands. */
  takes(atMs: number, rate: number): void {
    this.plays(atMs, Math.max(1, rate))
    if (atMs % this.gopMs !== 0) return
    this.fromMs = Math.max(this.fromMs, this.keyframeOf(atMs - KEPT_MS * this.speed))
  }

  private plays(atMs: number, speed: number): void {
    if (speed < this.speed) this.slowerSinceMs ??= this.newestMs
    const { slowerSinceMs } = this
    const isBehind = slowerSinceMs !== null && atMs - slowerSinceMs <= KEPT_MS * speed
    if (speed >= this.speed || !isBehind) {
      this.speed = speed
      this.slowerSinceMs = null
    }
    this.newestMs = Math.max(this.newestMs, atMs)
  }
}
