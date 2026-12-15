/**
 * Splits ffmpeg's `image2pipe` / mjpeg byte stream into whole JPEG frames.
 *
 * A frame starts at SOI + the first marker (`FF D8 FF`) and ends at EOI
 * (`FF D9`). Inside entropy-coded data every `FF` is followed by `00` (byte
 * stuffing) or a restart marker, so the first `FF D9` after the SOI is the end
 * of the frame; ffmpeg's mjpeg encoder writes a JFIF header only, no embedded
 * thumbnail that could carry an early EOI.
 *
 * Bounded on purpose: a stream that never produces an EOI is a corpse, not a
 * large picture, and growing a buffer for it would be a leak in a process that
 * serves every camera on the node.
 */

/** A 960-wide JPEG is well under 1 MiB; 4 MiB is a stream that is not JPEG. */
export const JPEG_FRAME_MAX_BYTES = 4 * 1024 * 1024

const SOI = Buffer.from([0xff, 0xd8, 0xff])
const EOI = Buffer.from([0xff, 0xd9])

export class JpegFrameSplitter {
  private pending: Buffer = Buffer.alloc(0)
  private faultReason: string | null = null

  /** Why the stream stopped being splittable, or `null` while it is healthy. */
  get fault(): string | null {
    return this.faultReason
  }

  /** Bytes held while waiting for the end of a frame. */
  get pendingBytes(): number {
    return this.pending.length
  }

  /** Feed a chunk; returns every frame it completed, in order. */
  push(chunk: Buffer): Buffer[] {
    if (this.faultReason !== null) return []
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    const frames: Buffer[] = []
    for (;;) {
      const start = this.pending.indexOf(SOI)
      if (start === -1) {
        // Keep the last two bytes: an SOI may be split across two chunks.
        this.pending = this.pending.subarray(Math.max(0, this.pending.length - 2))
        break
      }
      const end = this.pending.indexOf(EOI, start + SOI.length)
      if (end === -1) {
        this.pending = this.pending.subarray(start)
        if (this.pending.length > JPEG_FRAME_MAX_BYTES) {
          this.faultReason = `no JPEG end marker within ${String(JPEG_FRAME_MAX_BYTES)} bytes`
          this.pending = Buffer.alloc(0)
        }
        break
      }
      frames.push(Buffer.from(this.pending.subarray(start, end + EOI.length)))
      this.pending = this.pending.subarray(end + EOI.length)
    }
    return frames
  }
}
