/**
 * What a decoder is configured with, from the parameter sets of a video config: `avcC` for H.264,
 * `hvcC` for H.265 (ISO/IEC 14496-15).
 */
import type { VideoConfig } from '@dominevo/types/media-protocol'
import { box, type BoxPart, joinParts, u16 } from './boxes'

export interface CodecRecord {
  /** The sample entry it belongs in. The parameter sets are only here, never in the pictures. */
  readonly entry: 'avc1' | 'hvc1'
  readonly record: Uint8Array
}

const H264_SPS = 7
const H264_PPS = 8
const H265_SETS = [32, 33, 34] as const
const H265_SPS = 33
const H265_MAIN_10 = 2

const h264Type = (nal: Uint8Array): number => (nal[0] ?? 0) & 0x1f
const h265Type = (nal: Uint8Array): number => ((nal[0] ?? 0) >> 1) & 0x3f

/** The bytes a parser reads: without the 03 that keeps 00 00 0x from looking like a start code. */
function unescaped(nal: Uint8Array): Uint8Array {
  return nal.filter((byte, at) => !(byte === 3 && nal[at - 1] === 0 && nal[at - 2] === 0))
}

const withLength = (nal: Uint8Array): readonly BoxPart[] => [u16(nal.length), nal]

function avcRecord(sets: readonly Uint8Array[]): Uint8Array | null {
  const sequence = sets.filter((set) => h264Type(set) === H264_SPS)
  const picture = sets.filter((set) => h264Type(set) === H264_PPS)
  const [first] = sequence
  if (first === undefined || first.length < 4 || picture.length === 0) return null
  return box(
    'avcC',
    [1],
    first.subarray(1, 4),
    // Lengths of four bytes; the upper bits are reserved and set.
    [0xff, 0xe0 | sequence.length],
    ...sequence.flatMap(withLength),
    [picture.length],
    ...picture.flatMap(withLength),
  )
}

function hevcRecord(sets: readonly Uint8Array[]): Uint8Array | null {
  const sequence = sets.find((set) => h265Type(set) === H265_SPS)
  if (sequence === undefined) return null
  // Two bytes of NAL header and one of layers, then twelve of profile, tier and level.
  const profile = unescaped(sequence.subarray(0, 32)).subarray(3, 15)
  const groups = H265_SETS.map((type) => ({
    type,
    nals: sets.filter((set) => h265Type(set) === type),
  }))
  if (profile.length < 12 || groups.some(({ nals }) => nals.length === 0)) return null
  const extraBits = ((profile[0] ?? 0) & 0x1f) === H265_MAIN_10 ? 2 : 0
  return box(
    'hvcC',
    [1],
    profile,
    // No spatial segmentation or parallelism stated, 4:2:0, the bit depths, no average frame rate.
    [0xf0, 0, 0xfc, 0xfd, 0xf8 | extraBits, 0xf8 | extraBits, 0, 0],
    // One temporal layer, nested, lengths of four bytes.
    [0x0f, groups.length],
    ...groups.map(({ type, nals }) =>
      joinParts([[0x80 | type], u16(nals.length), ...nals.flatMap(withLength)]),
    ),
  )
}

/** `null` when a set a decoder needs is missing. */
export function codecRecordOf(config: VideoConfig): CodecRecord | null {
  const isH264 = config.codec === 'h264'
  const record = isH264 ? avcRecord(config.parameterSets) : hevcRecord(config.parameterSets)
  return record === null ? null : { entry: isH264 ? 'avc1' : 'hvc1', record }
}

/** What a media source is asked about. */
export const videoMimeOf = (codecString: string): string => `video/mp4; codecs="${codecString}"`
