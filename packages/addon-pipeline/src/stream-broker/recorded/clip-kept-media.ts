import type { ClipAudioFrame } from './clip-stream-audio.js'
import type { AccessUnit } from './segment-demux.js'

/**
 * How far behind the head a clip can still be entered, in time of the person who watches: at 2x it is
 * twice as much of the clip. A page shows a picture up to 2 s after it was handed over, so a position
 * that is forward for the person may be backward for the head.
 */
export const CLIP_KEPT_MS = 3_000

/** Above this the oldest goes, however fast the clip plays: a feeder that is full pauses its provider. */
export const CLIP_KEPT_MAX_BYTES = 16 * 1024 * 1024

/**
 * What was handed over of a clip stream last: from a keyframe on, about {@link CLIP_KEPT_MS}. A host
 * that places pictures by their own moment begins a run for every position and speed, and a run begins
 * with a keyframe (planning#1368). The camera does not send one again.
 */
export class ClipKeptMedia {
  private units: readonly AccessUnit[] = []
  private frames: readonly ClipAudioFrame[] = []
  private held = 0
  /** The speed the page may still be behind at. */
  private speed = 1
  /** The furthest moment that was handed over. */
  private newestMs = -Infinity
  /** Since here the clip plays slower than {@link speed}. */
  private slowerSinceMs: number | null = null

  constructor(private readonly maxBytes = CLIP_KEPT_MAX_BYTES) {}

  get bytes(): number {
    return this.held
  }

  /** The first moment that is still there; `null` when nothing is. */
  get startsAtMs(): number | null {
    return this.units[0]?.ptsMs ?? null
  }

  /** @param rate how fast it plays, 0 while it stands still. */
  picture(unit: AccessUnit, rate: number): void {
    this.units = [...this.units, unit]
    this.held += unit.data.byteLength
    this.plays(unit.ptsMs, rate)
    if (!unit.keyframe) return
    const from = unit.ptsMs - CLIP_KEPT_MS * this.speed
    const start = this.units.findLastIndex(({ keyframe, ptsMs }) => keyframe && ptsMs <= from)
    if (start > 0) this.forgetBefore(start)
    while (this.held > this.maxBytes) {
      const next = this.units.findIndex(({ keyframe }, at) => at > 0 && keyframe)
      if (next === -1) return
      this.forgetBefore(next)
    }
  }

  /** Handed over, or passed by a jump. */
  sound(frame: ClipAudioFrame): void {
    if (frame.ptsMs < (this.startsAtMs ?? frame.ptsMs)) return
    this.frames = [...this.frames, frame]
    this.held += frame.data.byteLength
  }

  /** Everything that is kept, which is not kept here any more. */
  takeBack(): {
    readonly units: readonly AccessUnit[]
    readonly frames: readonly ClipAudioFrame[]
  } {
    const { units, frames } = this
    this.units = []
    this.frames = []
    this.held = 0
    return { units, frames }
  }

  /** After it was slowed down, a page is still behind by what it had of the faster clip. */
  private plays(ptsMs: number, rate: number): void {
    const speed = Math.max(1, rate)
    if (speed >= this.speed) {
      this.speed = speed
      this.slowerSinceMs = null
    } else {
      this.slowerSinceMs ??= this.newestMs
      if (ptsMs - this.slowerSinceMs > CLIP_KEPT_MS * speed) {
        this.speed = speed
        this.slowerSinceMs = null
      }
    }
    this.newestMs = Math.max(this.newestMs, ptsMs)
  }

  private forgetBefore(start: number): void {
    this.units = this.units.slice(start)
    const { startsAtMs } = this
    this.frames = this.frames.filter(({ ptsMs }) => startsAtMs === null || ptsMs >= startsAtMs)
    this.held = [...this.units, ...this.frames].reduce((sum, { data }) => sum + data.byteLength, 0)
  }
}
