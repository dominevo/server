import { AAC_OUTPUT_RATE } from '../aac/aac-encoder-child.js'
import { frameMs } from '../aac/audio-config.js'

/** From here on, a moment of what was fed was heard at this one. */
interface Anchor {
  readonly fedMs: number
  readonly heardAtMs: number
}

export const ENCODED_FRAME_MS = frameMs({ sampleRate: AAC_OUTPUT_RATE })
const SAME_MS = 1

/**
 * When the frames of our encoder were heard. It puts one frame of silence before what it is fed
 * (measured: ffmpeg 7.1 and 8.1, against the encoder's own time stamps and two decoders), so its
 * frame `n` holds what was fed from `n - 1` frames on, and the first one holds nothing.
 */
export class EncoderTimeline {
  private anchors: readonly Anchor[] = []
  private fedMs = 0
  private frames = 0

  fed(durationMs: number, heardAtMs: number): void {
    const last = this.anchors.at(-1)
    const expected = last === undefined ? null : last.heardAtMs + this.fedMs - last.fedMs
    if (expected === null || Math.abs(expected - heardAtMs) > SAME_MS) {
      this.anchors = [...this.anchors, { fedMs: this.fedMs, heardAtMs }]
    }
    this.fedMs += durationMs
  }

  /** The next frame came out. `null` for the one that holds nothing. */
  frame(): number | null {
    const fromMs = (this.frames - 1) * ENCODED_FRAME_MS
    this.frames += 1
    if (fromMs < 0) return null
    const at = Math.max(
      0,
      this.anchors.findLastIndex((anchor) => anchor.fedMs <= fromMs),
    )
    this.anchors = this.anchors.slice(at)
    const [anchor] = this.anchors
    return anchor === undefined ? null : anchor.heardAtMs + fromMs - anchor.fedMs
  }
}
