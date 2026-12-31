import { encodeMediaPieces } from '@dominevo/types'
import { PIECE_BYTES } from './limits.js'
import type { NextNumber } from './scheduler.js'
import type { VideoUnit } from './video-units.js'

interface PictureHeader {
  readonly run: number
  readonly timeMs: number
  /** The time or the source jumped before it. */
  readonly jumped: boolean
  /** To be decoded, not shown. */
  readonly burst: boolean
  /** To be shown and to stay: nothing follows it by itself. */
  readonly still?: boolean
}

interface WrittenPicture {
  readonly number: number
  readonly messages: readonly Uint8Array[]
}

/**
 * Writes the pictures of one stream in the order they leave. The config goes before the first picture
 * of every run, and before the first one it changed for: a page that drops a run that was replaced
 * drops its config with it.
 */
export class PictureWriter {
  private epoch = 0
  /** The config that left last, and the run it left in. */
  private sent: { readonly config: Uint8Array; readonly run: number } | null = null

  constructor(private readonly stream: number) {}

  write(unit: VideoUnit, header: PictureHeader, next: NextNumber): WrittenPicture {
    const { stream } = this
    const { run, timeMs } = header
    const config = this.configBefore(unit, run, timeMs, next)
    const number = next()
    const flags = {
      keyframe: unit.keyframe,
      discontinuity: header.jumped,
      burst: header.burst,
      still: header.still === true,
    }
    const { epoch } = this
    const picture = { kind: 'video-unit', stream, flags, seq: number, timeMs, epoch, run } as const
    return {
      number,
      messages: [...config, ...encodeMediaPieces(picture, unit.payload, PIECE_BYTES)],
    }
  }

  private configBefore(
    unit: VideoUnit,
    run: number,
    timeMs: number,
    next: NextNumber,
  ): readonly Uint8Array[] {
    if (this.sent?.run === run && this.sent.config === unit.config) return []
    this.sent = { config: unit.config, run }
    this.epoch += 1
    const { stream, epoch } = this
    const header = { kind: 'video-config', stream, seq: next(), timeMs, epoch, run } as const
    return encodeMediaPieces(header, unit.config)
  }
}
