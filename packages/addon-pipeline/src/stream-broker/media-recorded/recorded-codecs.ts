import type { MediaAccept } from '@dominevo/types'
import { codecStringOf } from '../media-session/codec-string.js'
import { heard, type OpenRefusal } from '../media-session/index.js'
import { nalsOfPicture } from '../media-session/video-units.js'
import { chooseCodec } from '../media-socket/codec-table.js'
import type { PlacedUnit } from '../recorded/recorded-feeder.js'
import { type GopVideoCodec, nalTypeOf } from '../stream-broker/gop-attach/picture-head.js'
import { CODEC_HOLDS_FOR_MS } from './limits.js'

/** Why a recording is not shown: the device said no, or was never asked. */
export interface CodecRefusal {
  readonly reason: Extract<OpenRefusal['reason'], 'codec-unsupported' | 'codec-unasked'>
  readonly codec: string
}

interface Seen {
  readonly refusal: CodecRefusal
  readonly atMs: number
}

export const asBuffer = ({ buffer, byteOffset, byteLength }: Uint8Array): Buffer =>
  Buffer.from(buffer, byteOffset, byteLength)

export const codecOf = (codec: PlacedUnit['codec']): GopVideoCodec =>
  codec === 'H264' ? 'h264' : 'h265'

const SEQUENCE_SET = { h264: 7, h265: 33 } as const

/**
 * What a device can play of the recordings of one camera (planning#1368). A quality is judged by its
 * first keyframe, before a byte of it is sent, and one that cannot be played counts as not recorded
 * around that moment, so that the timeline looks for another quality as it does for one without
 * footage. Nothing is converted here.
 */
export class RecordedCodecs {
  private readonly unplayable = new Map<string, Seen>()
  private lastSet: { readonly set: Buffer; readonly refusal: CodecRefusal | null } | null = null

  constructor(private accept: MediaAccept) {}

  /** `null`: it can be played. */
  judge(keyframe: Buffer, codec: GopVideoCodec): CodecRefusal | null {
    const set = nalsOfPicture(keyframe).find((nal) => nalTypeOf(nal, codec) === SEQUENCE_SET[codec])
    if (set !== undefined && this.lastSet?.set.equals(set) === true) return this.lastSet.refusal
    const string = set === undefined ? null : codecStringOf(codec, set)
    const choice = chooseCodec({ codec, string }, this.accept)
    const refusal = ((): CodecRefusal | null => {
      if (choice.kind === 'as-is') return null
      if (choice.kind === 'ask') return { reason: 'codec-unasked', codec: choice.codec }
      return { reason: 'codec-unsupported', codec: string ?? codec }
    })()
    if (set !== undefined) this.lastSet = { set: Buffer.from(set), refusal }
    return refusal
  }

  refuse(profile: string, atMs: number, refusal: CodecRefusal): void {
    this.unplayable.set(profile, { refusal, atMs })
  }

  /** Why this quality is not shown around that moment; `null` when nothing is known against it. */
  against(profile: string, atMs: number): CodecRefusal | null {
    const seen = this.unplayable.get(profile)
    if (seen === undefined || Math.abs(seen.atMs - atMs) > CODEC_HOLDS_FOR_MS) return null
    return seen.refusal
  }

  /** The device answered about more codecs. */
  answered(accept: MediaAccept): void {
    this.accept = heard(this.accept, accept)
    this.lastSet = null
    this.unplayable.clear()
  }
}
