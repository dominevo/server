/**
 * Where the frames of one source of sound go in its media, which starts at 0 with the first of them.
 * Frames that follow each other are placed by counting samples: their times are whole milliseconds,
 * or worse, and a hole of a rounded one would stop the playhead. What was lost leaves a hole.
 */
import type { AacFraming } from '../fmp4'

/** Frames that were left out or repeated are far behind the playhead by then. */
const REMEMBERED = 100
/** Up to here a frame is only badly timed. The hub corrects its own times from there on. */
const BADLY_TIMED_MS = 100

/** The time of the stream and that of the media run together within one. */
interface Piece {
  readonly startMs: number
  /** Samples from the start of the media. */
  readonly start: number
  /** Samples from the start to the end of the last frame. */
  readonly length: number
}

export class SoundTimeline {
  private pieces: readonly Piece[]

  /** @param startMs the time of the first frame. */
  constructor(
    private readonly framing: AacFraming,
    startMs: number,
  ) {
    this.pieces = [{ startMs, start: 0, length: 0 }]
  }

  get frameMs(): number {
    return this.msOf(this.framing.samplesPerFrame)
  }

  /** @returns where the frame starts, in samples. */
  place(timeMs: number): number {
    const { sampleRate, samplesPerFrame } = this.framing
    // The media only goes on: what follows is measured from here.
    if (this.endMs - timeMs > BADLY_TIMED_MS) this.join(timeMs, 0)
    const { last } = this
    const passed = ((timeMs - last.startMs) * sampleRate) / 1000
    const isNext = timeMs - this.endMs <= BADLY_TIMED_MS
    const from = isNext ? last.length : Math.round(passed)
    this.pieces = [...this.pieces.slice(0, -1), { ...last, length: from + samplesPerFrame }]
    return last.start + from
  }

  /** The next frame is not played: what follows it comes that much earlier. */
  leaveOut(): void {
    this.join(this.endMs + this.frameMs, 0)
  }

  /** The last frame is played once more: what follows comes that much later. @returns as `place`. */
  again(): number {
    return this.join(this.endMs - this.frameMs, this.framing.samplesPerFrame)
  }

  /** Where that moment of the stream is, in media seconds. */
  at(timeMs: number): number {
    return this.within(
      this.pieces.findLast(({ startMs }) => startMs <= timeMs),
      timeMs,
    )
  }

  /** Where it would be if all sound were placed like the next frame. */
  nextAt(timeMs: number): number {
    return this.within(this.last, timeMs)
  }

  private get last(): Piece {
    return this.pieces.at(-1) ?? { startMs: 0, start: 0, length: 0 }
  }

  /** Of the stream, after the last frame. */
  private get endMs(): number {
    return this.last.startMs + this.msOf(this.last.length)
  }

  private msOf(samples: number): number {
    return (samples * 1000) / this.framing.sampleRate
  }

  private within(piece: Piece | undefined, timeMs: number): number {
    const { startMs, start } = piece ?? this.pieces[0] ?? this.last
    return (this.msOf(start) + timeMs - startMs) / 1000
  }

  private join(startMs: number, length: number): number {
    const start = this.last.start + this.last.length
    this.pieces = [...this.pieces.slice(1 - REMEMBERED), { startMs, start, length }]
    return start
  }
}
