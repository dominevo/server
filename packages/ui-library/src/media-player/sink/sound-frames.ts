/** The newest frames of sound of a view, whichever of its streams they came in. */
import type { AudioConfig } from '@dominevo/types/media-protocol'
import { type AacFraming, aacFramingOf, audioInitSegment, audioMimeOf } from '../fmp4'
import type { PicturePart } from './timeline'

/** Some seconds: a stream whose picture is not shown yet has its sound here. */
const KEPT_MAX = 300
/** So far back it is another recording, or another clock. Less is the same sound, badly timed. */
const BACK_MS = 1_000

/** Frames that one decoder plays one after the other: another object, another source. */
export interface SoundSeries {
  readonly mime: string
  readonly init: Uint8Array
  readonly specificConfig: Uint8Array
  readonly framing: AacFraming
}

export interface SoundFrame {
  readonly part: PicturePart
  readonly series: SoundSeries
  readonly timeMs: number
  readonly payload: Uint8Array
}

const isAlike = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, at) => byte === other[at])
export const frameMsOf = ({ series: { framing } }: SoundFrame): number =>
  (framing.samplesPerFrame / framing.sampleRate) * 1000

export class SoundFrames {
  private readonly series = new WeakMap<PicturePart, SoundSeries>()
  private frames: readonly SoundFrame[] = []

  has(part: PicturePart): boolean {
    return this.series.has(part)
  }

  seriesOf(part: PicturePart): SoundSeries | null {
    return this.series.get(part) ?? null
  }

  /** Its frames cannot be played any more, until there is another config. */
  forget(part: PicturePart): void {
    this.series.delete(part)
  }

  /** @returns what a media source is asked about, or `null`: nothing can be made of this config. */
  config(part: PicturePart, config: AudioConfig): string | null {
    const framing = aacFramingOf(config.specificConfig)
    const init = audioInitSegment(config)
    if (framing === null || init === null) return null
    const mime = audioMimeOf(config.codecString)
    const known = this.series.get(part)
    if (known === undefined || known.mime !== mime || !isAlike(known.init, init)) {
      const specificConfig = config.specificConfig.slice()
      this.series.set(part, { mime, init, specificConfig, framing })
    }
    return mime
  }

  /** The payload is copied: it belongs to the message it came in. */
  take(part: PicturePart, timeMs: number, payload: Uint8Array): SoundFrame | null {
    const known = this.series.get(part)
    if (known === undefined) return null
    const last = this.newest(part)
    const isBack = last?.series === known && timeMs < last.timeMs - BACK_MS
    const series = isBack ? { ...known } : known
    if (isBack) this.series.set(part, series)
    const frame = { part, series, timeMs, payload: payload.slice() }
    this.frames = [...this.frames.slice(1 - KEPT_MAX), frame]
    return frame
  }

  /** Sound of the part that is here beyond that moment, in ms. `null`: there is none of it. */
  leftMs(part: PicturePart, timeMs: number): number | null {
    const last = this.newest(part)
    return last === undefined ? null : last.timeMs + frameMsOf(last) - timeMs
  }

  /** The frame that is heard at that moment, nearly. */
  dueAt(part: PicturePart, timeMs: number): SoundFrame | null {
    const due = this.frames.findLast((frame) => {
      const half = frameMsOf(frame) / 2
      return frame.part === part && Math.abs(frame.timeMs - timeMs) <= half + 1
    })
    return due ?? null
  }

  /** The first one that begins then, or later. */
  startingAt(part: PicturePart, timeMs: number): SoundFrame | null {
    return this.frames.find((frame) => frame.part === part && frame.timeMs >= timeMs) ?? null
  }

  /** That one and all that follow it for the same decoder. */
  from(first: SoundFrame): readonly SoundFrame[] {
    return this.frames
      .slice(this.frames.indexOf(first))
      .filter(({ series }) => series === first.series)
  }

  /** The ones before it for the same decoder. */
  before(frame: SoundFrame, count: number): readonly SoundFrame[] {
    return this.frames
      .slice(0, Math.max(0, this.frames.indexOf(frame)))
      .filter(({ series }) => series === frame.series)
      .slice(-count)
  }

  newest(part: PicturePart): SoundFrame | undefined {
    return this.frames.findLast((frame) => frame.part === part)
  }
}
