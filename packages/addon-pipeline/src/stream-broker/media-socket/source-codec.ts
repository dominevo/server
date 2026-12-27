import { codecStringOf } from '../media-session/codec-string.js'
import type { AttachableBroker } from '../stream-broker/gop-attach/attachable-broker.js'
import type { GopAttachHandle } from '../stream-broker/gop-attach/gop-attachment.js'
import {
  type GopVideoCodec,
  nalTypeOf,
  readPictureHead,
  videoCodecOf,
} from '../stream-broker/gop-attach/picture-head.js'
import { SOURCE_CODEC_MAX_MS } from './limits.js'

/** What a decoder is asked about a stream. */
export interface SourceCodec {
  readonly codec: GopVideoCodec
  /** The exact string, or `null` while no sequence parameter set was seen. */
  readonly string: string | null
}

export interface CodecReading {
  /** `null`: the source said nothing in time. */
  readonly codec: SourceCodec | null
  /** The source is held until then, so that the attach that follows does not dial it again. */
  release(): void
}

const isSequenceSet = (nal: Buffer, codec: GopVideoCodec): boolean =>
  nalTypeOf(nal, codec) === (codec === 'h264' ? 7 : 33)

/**
 * The codec of a stream as its pictures say it: at once from the GOP the broker holds, else from what
 * the source declares when it is dialled or from its first keyframe, whichever comes first.
 */
export function readSourceCodec(
  broker: AttachableBroker,
  signal: AbortSignal,
): Promise<CodecReading> {
  return new Promise((resolve) => {
    let settled = false
    let handle: GopAttachHandle | null = null
    let timer: NodeJS.Timeout | undefined
    let unsubscribe = (): void => {}
    let codec: GopVideoCodec | null = null
    const settle = (set: Buffer | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      unsubscribe()
      signal.removeEventListener('abort', giveUp)
      const declared = broker.getStats().codec
      const known = codec ?? (declared === undefined ? null : videoCodecOf(declared))
      const string = known === null || set === null ? null : codecStringOf(known, set)
      resolve({
        codec: known === null ? null : { codec: known, string },
        release: () => handle?.close(),
      })
    }
    const giveUp = (): void => settle(null)
    handle = broker.attachFromCurrentGop(
      {
        onStart: (start) => {
          codec = start.codec
        },
        onUnit: ({ data }) => {
          if (!settled && codec !== null) settle(readPictureHead(data, codec).sps)
        },
        onClosed: giveUp,
      },
      { kind: 'warmup', media: 'video' },
    )
    if (settled) return
    timer = setTimeout(giveUp, SOURCE_CODEC_MAX_MS)
    signal.addEventListener('abort', giveUp)
    if (signal.aborted) return giveUp()
    const stop = broker.onSdpParameterSets((sets) => {
      const declared = videoCodecOf(broker.getStats().codec)
      const set = sets.find((nal) => isSequenceSet(nal, declared))
      if (set !== undefined) settle(set)
    })
    // It may have answered at once.
    if (settled) stop()
    else unsubscribe = stop
  })
}
