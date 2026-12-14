/**
 * The tail of a held shell (planning#1247): the last `capacity` bytes of output, the oldest bytes
 * dropped first. A held shell gives the pty no backpressure, so the ring just overwrites.
 */
const REPLAY_FRAME_BYTES = 1 << 16

export interface RingTail {
  /** The held bytes, oldest first, in frames a socket takes comfortably. */
  readonly frames: readonly Buffer[]
  readonly bytes: number
  /** Bytes were dropped since the ring was last emptied. */
  readonly truncated: boolean
}

export class TailRing {
  private chunks: Buffer[] = []
  private size = 0
  private dropped = false

  constructor(private readonly capacity: number) {}

  push(chunk: Buffer): void {
    if (chunk.length === 0) return
    this.chunks.push(chunk)
    this.size += chunk.length
    while (this.size > this.capacity) {
      const excess = this.size - this.capacity
      const head = this.chunks[0]
      if (head === undefined) break
      this.dropped = true
      if (head.length <= excess) {
        this.chunks.shift()
        this.size -= head.length
      } else {
        this.chunks[0] = head.subarray(excess)
        this.size -= excess
      }
    }
  }

  /** Hand over what is held and start empty. */
  take(): RingTail {
    const all = Buffer.concat(this.chunks)
    const frames: Buffer[] = []
    for (let at = 0; at < all.length; at += REPLAY_FRAME_BYTES)
      frames.push(all.subarray(at, at + REPLAY_FRAME_BYTES))
    const tail: RingTail = {
      frames,
      bytes: all.length,
      truncated: this.dropped,
    }
    this.chunks = []
    this.size = 0
    this.dropped = false
    return tail
  }
}
