import type { ClipAudioFrame } from './clip-stream-audio.js'
import type { AccessUnit } from './segment-demux.js'

/**
 * How far behind the head a clip can still be entered. A page shows a picture up to 2 s after it was
 * handed over, so a jump that is forward for the person may be backward for the head.
 */
export const CLIP_KEPT_MS = 3_000

/**
 * What was handed over of a clip stream last: from a keyframe on, about {@link CLIP_KEPT_MS}. A host
 * that places pictures by their own moment begins a run for every position and speed, and a run begins
 * with a keyframe (planning#1368). The camera does not send one again.
 */
export class ClipKeptMedia {
  private units: readonly AccessUnit[] = []
  private frames: readonly ClipAudioFrame[] = []
  private held = 0

  get bytes(): number {
    return this.held
  }

  /** The first moment that is still there; `null` when nothing is. */
  get startsAtMs(): number | null {
    return this.units[0]?.ptsMs ?? null
  }

  picture(unit: AccessUnit): void {
    this.units = [...this.units, unit]
    this.held += unit.data.byteLength
    const from = unit.ptsMs - CLIP_KEPT_MS
    const start = unit.keyframe
      ? this.units.findLastIndex(({ keyframe, ptsMs }) => keyframe && ptsMs <= from)
      : -1
    if (start > 0) this.forgetBefore(start)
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

  private forgetBefore(start: number): void {
    this.units = this.units.slice(start)
    const { startsAtMs } = this
    this.frames = this.frames.filter(({ ptsMs }) => startsAtMs === null || ptsMs >= startsAtMs)
    this.held = [...this.units, ...this.frames].reduce((sum, { data }) => sum + data.byteLength, 0)
  }
}
