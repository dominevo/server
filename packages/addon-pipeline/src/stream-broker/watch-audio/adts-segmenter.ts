/**
 * Cuts a stream of ADTS AAC frames into HLS "packed audio" segments (planning#1282 P3e-2).
 *
 * Packed audio is a bare `.aac` segment, each beginning with an ID3 tag whose PRIV frame
 * `com.apple.streaming.transportStreamTimestamp` carries the segment's first presentation time
 * (90 kHz, 33 bit) — that is how an Apple player stitches segments without a container. The
 * timestamp is the running sum of the frames emitted so far, so it is monotonic across the
 * segments of one camera whatever the encoder did in between.
 */

const ADTS_SAMPLE_RATES: readonly number[] = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
]
const SAMPLES_PER_FRAME = 1024
const TS_CLOCK_HZ = 90_000
const TS_MODULO = 2 ** 33
const PRIV_OWNER = 'com.apple.streaming.transportStreamTimestamp'
const MAX_PENDING_BYTES = 64 * 1024

export interface AudioSegment {
  /** The media sequence number: starts at the segmenter's first, +1 per segment. */
  readonly seq: number
  readonly durationMs: number
  /** ID3 timestamp tag followed by whole ADTS frames. */
  readonly data: Buffer
}

export interface AdtsSegmenterOptions {
  readonly targetMs: number
  readonly onSegment: (segment: AudioSegment) => void
  readonly firstSeq?: number
}

function synchsafe(value: number): Buffer {
  return Buffer.from([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ])
}

/** The ID3v2.4 tag opening every packed-audio segment. */
export function buildTimestampTag(ticks90k: number): Buffer {
  const owner = Buffer.from(`${PRIV_OWNER}\0`, 'latin1')
  const stamp = Buffer.alloc(8)
  stamp.writeBigUInt64BE(BigInt(Math.trunc(ticks90k) % TS_MODULO))
  const payload = Buffer.concat([owner, stamp])
  const frame = Buffer.concat([
    Buffer.from('PRIV', 'latin1'),
    synchsafe(payload.length),
    Buffer.alloc(2),
    payload,
  ])
  return Buffer.concat([
    Buffer.from('ID3', 'latin1'),
    Buffer.from([4, 0, 0]),
    synchsafe(frame.length),
    frame,
  ])
}

export class AdtsSegmenter {
  private pending: Buffer = Buffer.alloc(0)
  private frames: Buffer[] = []
  private framesMs = 0
  private seq: number
  private ticks = 0
  private segmentStartTicks = 0

  constructor(private readonly options: AdtsSegmenterOptions) {
    this.seq = options.firstSeq ?? 0
  }

  /** Bytes straight off the encoder; any split is fine. */
  push(chunk: Buffer): void {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    for (;;) {
      const frame = this.nextFrame()
      if (frame === null) break
      this.accept(frame.data, frame.sampleRate)
    }
    if (this.pending.length > MAX_PENDING_BYTES) this.pending = Buffer.alloc(0)
  }

  /** Drop a half-built segment (the encoder restarted); the sequence and the clock go on. */
  discardPartial(): void {
    this.pending = Buffer.alloc(0)
    this.frames = []
    this.framesMs = 0
    this.segmentStartTicks = this.ticks
  }

  private nextFrame(): { data: Buffer; sampleRate: number } | null {
    const buf = this.pending
    let at = 0
    // Resynchronise on the 12-bit syncword.
    while (at + 1 < buf.length && !(buf[at] === 0xff && ((buf[at + 1] ?? 0) & 0xf0) === 0xf0))
      at += 1
    if (at > 0) this.pending = buf.subarray(at)
    const b = this.pending
    if (b.length < 7) return null
    const index = ((b[2] ?? 0) >> 2) & 0x0f
    const length = (((b[3] ?? 0) & 0x03) << 11) | ((b[4] ?? 0) << 3) | ((b[5] ?? 0) >> 5)
    const sampleRate = ADTS_SAMPLE_RATES[index]
    if (sampleRate === undefined || length < 7) {
      this.pending = b.subarray(1)
      return this.nextFrame()
    }
    if (b.length < length) return null
    const data = Buffer.from(b.subarray(0, length))
    this.pending = b.subarray(length)
    return { data, sampleRate }
  }

  private accept(frame: Buffer, sampleRate: number): void {
    this.frames.push(frame)
    this.framesMs += (SAMPLES_PER_FRAME / sampleRate) * 1000
    this.ticks += Math.round((SAMPLES_PER_FRAME / sampleRate) * TS_CLOCK_HZ)
    if (this.framesMs < this.options.targetMs) return
    const segment: AudioSegment = {
      seq: this.seq,
      durationMs: Math.round(this.framesMs),
      data: Buffer.concat([buildTimestampTag(this.segmentStartTicks), ...this.frames]),
    }
    this.seq += 1
    this.frames = []
    this.framesMs = 0
    this.segmentStartTicks = this.ticks
    this.options.onSegment(segment)
  }
}
