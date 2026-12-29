import { AAC_SAMPLE_RATES } from '../rtsp/audio/aac-config.js'

const MAX_PENDING_BYTES = 64 * 1024
const SHORT_HEADER_BYTES = 7
const HEADER_WITH_CHECKSUM_BYTES = 9

export interface AdtsFrame {
  /** The whole frame, its header included. A copy. */
  readonly data: Buffer
  /** The frame without its header: a view of `data`. */
  readonly raw: Buffer
  readonly sampleRate: number
}

interface AdtsHeader {
  readonly headerBytes: number
  readonly frameBytes: number
  readonly sampleRate: number
}

const hasSync = (bytes: Uint8Array, at: number): boolean =>
  bytes[at] === 0xff && ((bytes[at + 1] ?? 0) & 0xf6) === 0xf0

/** `null` when there is no header here. */
function headerAt(bytes: Uint8Array): AdtsHeader | null {
  if (bytes.byteLength < SHORT_HEADER_BYTES || !hasSync(bytes, 0)) return null
  const [, flags = 0, shape = 0, high = 0, middle = 0, low = 0] = bytes
  const sampleRate = AAC_SAMPLE_RATES[(shape >> 2) & 0x0f]
  const frameBytes = ((high & 0x03) << 11) | (middle << 3) | (low >> 5)
  const headerBytes = (flags & 1) === 1 ? SHORT_HEADER_BYTES : HEADER_WITH_CHECKSUM_BYTES
  if (sampleRate === undefined || frameBytes < headerBytes) return null
  return { headerBytes, frameBytes, sampleRate }
}

/** One AAC frame as a source delivers it, without the header some of them leave on. */
export function withoutAdtsHeader(frame: Uint8Array): Uint8Array {
  const header = headerAt(frame)
  if (header === null || header.frameBytes !== frame.byteLength) return frame
  return frame.subarray(header.headerBytes)
}

/** Cuts a byte stream into ADTS frames. Any split of it is fine; what is no frame is skipped. */
export class AdtsReader {
  private pending: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): readonly AdtsFrame[] {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    const frames: AdtsFrame[] = []
    for (let frame = this.next(); frame !== null; frame = this.next()) frames.push(frame)
    if (this.pending.length > MAX_PENDING_BYTES) this.reset()
    return frames
  }

  reset(): void {
    this.pending = Buffer.alloc(0)
  }

  private next(): AdtsFrame | null {
    for (;;) {
      let at = 0
      while (at + 1 < this.pending.length && !hasSync(this.pending, at)) at += 1
      if (at > 0) this.pending = this.pending.subarray(at)
      if (this.pending.length < SHORT_HEADER_BYTES) return null
      const header = headerAt(this.pending)
      if (header !== null) {
        const { frameBytes, headerBytes, sampleRate } = header
        if (this.pending.length < frameBytes) return null
        const data = Buffer.from(this.pending.subarray(0, frameBytes))
        this.pending = this.pending.subarray(frameBytes)
        return { data, raw: data.subarray(headerBytes), sampleRate }
      }
      this.pending = this.pending.subarray(1)
    }
  }
}
