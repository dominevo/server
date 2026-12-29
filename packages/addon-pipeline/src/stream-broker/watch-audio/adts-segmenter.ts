/**
 * Cuts a stream of ADTS AAC frames into HLS "packed audio" segments (planning#1282 P3e-2).
 *
 * Packed audio is a bare `.aac` segment, each beginning with an ID3 tag whose PRIV frame
 * `com.apple.streaming.transportStreamTimestamp` carries the segment's first presentation time
 * (90 kHz, 33 bit) — that is how an Apple player stitches segments without a container. The
 * timestamp is the running sum of the frames emitted so far, so it is monotonic across the
 * segments of one camera whatever the encoder did in between.
 */

import { AdtsReader } from '../aac/adts-reader.js'
import { AAC_FRAME_SAMPLES } from '../aac/audio-config.js'

const TS_CLOCK_HZ = 90_000
const TS_MODULO = 2 ** 33
const PRIV_OWNER = 'com.apple.streaming.transportStreamTimestamp'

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
  private readonly reader = new AdtsReader()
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
    for (const { data, sampleRate } of this.reader.push(chunk)) this.accept(data, sampleRate)
  }

  /** Drop a half-built segment (the encoder restarted); the sequence and the clock go on. */
  discardPartial(): void {
    this.reader.reset()
    this.frames = []
    this.framesMs = 0
    this.segmentStartTicks = this.ticks
  }

  private accept(frame: Buffer, sampleRate: number): void {
    this.frames.push(frame)
    this.framesMs += (AAC_FRAME_SAMPLES / sampleRate) * 1000
    this.ticks += Math.round((AAC_FRAME_SAMPLES / sampleRate) * TS_CLOCK_HZ)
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
