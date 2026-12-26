/**
 * States "no reordering" in the sequence parameter set of a stream, so that a decoder shows each
 * picture as soon as it has it. Without the statement it must assume the most its level allows and
 * holds pictures back.
 *
 * ONLY for a stream whose pictures arrive in the order they are shown. Whether they do is the
 * caller's knowledge, from the pictures: a set may be silent, or state a depth it never uses. On a
 * stream that does reorder this would make the decoder show pictures in the wrong order.
 *
 * H.264: `max_num_reorder_frames`, in the optional last block of the set: written when missing.
 * H.265: `sps_max_num_reorder_pics`, always present, once per sub-layer: only ever changed. The
 * video parameter set keeps its own copy, an upper bound that stays true.
 */
import {
  type BitReplacement,
  BitReader,
  PARAMETER_SET_MAX_BYTES,
  payloadBits,
  replaceBits,
  ueBits,
  unescapeNal,
} from './nal-bits.js'
import type { MediaVideoCodec } from './payloads.js'
import { type MediaResult, refused, taken } from './result.js'

export type ReorderingAction = 'added' | 'changed' | 'unchanged'

export interface RewrittenSet {
  readonly action: ReorderingAction
  /** The very same bytes when `unchanged`. */
  readonly nal: Uint8Array
}
export interface RewrittenSets {
  readonly action: ReorderingAction
  readonly parameterSets: readonly Uint8Array[]
}

interface PlannedRewrite {
  readonly action: ReorderingAction
  readonly replacements: readonly BitReplacement[]
}

const H264_SEQUENCE_SET = 7
const H265_SEQUENCE_SET = 33
/** `sps_max_sub_layers_minus1`: 7 is not a value of the standard. */
const H265_MAX_SUB_LAYERS = 6
/** Profiles whose set carries the chroma format, the bit depths and the scaling lists. */
const H264_HIGH_PROFILES: ReadonlySet<number> = new Set([
  100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135,
])
const UNCHANGED: PlannedRewrite = { action: 'unchanged', replacements: [] }

function skipScalingList(reader: BitReader, size: number): void {
  let last = 8
  for (let index = 0; index < size && !reader.overrun; index += 1) {
    const next = (last + reader.se() + 256) % 256
    if (next === 0) return
    last = next
  }
}

function skipHighProfileFields(reader: BitReader): void {
  const chroma = reader.ue()
  if (chroma === 3) reader.skip(1)
  reader.skipUe(2)
  reader.skip(1)
  if (!reader.flag()) return
  const lists = chroma === 3 ? 12 : 8
  for (let index = 0; index < lists; index += 1) {
    if (reader.flag()) skipScalingList(reader, index < 6 ? 16 : 64)
  }
}

function skipPictureOrder(reader: BitReader): void {
  const type = reader.ue()
  if (type === 0) reader.skipUe(1)
  if (type !== 1) return
  reader.skip(1)
  reader.skipUe(2)
  reader.skipUe(reader.ue())
}

function skipHrd(reader: BitReader): void {
  const count = reader.ue() + 1
  reader.skip(8)
  for (let index = 0; index < count && !reader.overrun; index += 1) {
    reader.skipUe(2)
    reader.skip(1)
  }
  reader.skip(20)
}

/** From after the "usability information present" flag up to the flag of its last block. */
function skipUsabilityInformation(reader: BitReader): void {
  if (reader.flag() && reader.bits(8) === 255) reader.skip(32)
  if (reader.flag()) reader.skip(1)
  if (reader.flag()) {
    reader.skip(4)
    if (reader.flag()) reader.skip(24)
  }
  if (reader.flag()) reader.skipUe(2)
  if (reader.flag()) reader.skip(65)
  const nalHrd = reader.flag()
  if (nalHrd) skipHrd(reader)
  const vclHrd = reader.flag()
  if (vclHrd) skipHrd(reader)
  if (nalHrd || vclHrd) reader.skip(1)
  reader.skip(1)
}

/**
 * The last block, present and complete. The fields before the depth take the values a decoder
 * assumes when the block is absent, so nothing else changes meaning; the buffer is what the
 * stream's own reference pictures need.
 */
const restrictionBlock = (references: number): string =>
  `11${ueBits(2)}${ueBits(1)}${ueBits(15)}${ueBits(15)}${ueBits(0)}${ueBits(Math.max(1, references))}`

function planH264(reader: BitReader): PlannedRewrite {
  reader.skip(8)
  const profile = reader.bits(8)
  reader.skip(16)
  reader.skipUe(1)
  if (H264_HIGH_PROFILES.has(profile)) skipHighProfileFields(reader)
  reader.skipUe(1)
  skipPictureOrder(reader)
  const references = reader.ue()
  reader.skip(1)
  reader.skipUe(2)
  if (!reader.flag()) reader.skip(1)
  reader.skip(1)
  if (reader.flag()) reader.skipUe(4)

  const usabilityAt = reader.position
  if (!reader.flag()) {
    const bits = `1${'0'.repeat(8)}${restrictionBlock(references)}`
    return { action: 'added', replacements: [{ from: usabilityAt, to: usabilityAt + 1, bits }] }
  }
  skipUsabilityInformation(reader)
  const blockAt = reader.position
  if (!reader.flag()) {
    const bits = restrictionBlock(references)
    return { action: 'added', replacements: [{ from: blockAt, to: blockAt + 1, bits }] }
  }
  reader.skip(1)
  reader.skipUe(4)
  const depth = depthAt(reader)
  reader.skipUe(1)
  return depth === null ? UNCHANGED : { action: 'changed', replacements: [depth] }
}

/** Reads one depth; the replacement when it is not 0 already. */
function depthAt(reader: BitReader): BitReplacement | null {
  const from = reader.position
  return reader.ue() === 0 ? null : { from, to: reader.position, bits: ueBits(0) }
}

function skipProfileTierLevel(reader: BitReader, subLayers: number): void {
  reader.skip(96)
  if (subLayers === 0) return
  const present = Array.from({ length: subLayers }, () => ({
    profile: reader.flag(),
    level: reader.flag(),
  }))
  reader.skip((8 - subLayers) * 2)
  for (const { profile, level } of present) reader.skip((profile ? 88 : 0) + (level ? 8 : 0))
}

/**
 * The depth sits in the middle of the set and what follows is copied unread, so the fields up to it
 * are held to the ranges of the standard instead: `null` when one is outside.
 */
function planH265(reader: BitReader): PlannedRewrite | null {
  reader.skip(16 + 4)
  const subLayers = reader.bits(3)
  if (subLayers > H265_MAX_SUB_LAYERS) return null
  reader.skip(1)
  skipProfileTierLevel(reader, subLayers)
  reader.skipUe(1)
  const chroma = reader.ue()
  if (chroma === 3) reader.skip(1)
  reader.skipUe(2)
  if (reader.flag()) reader.skipUe(4)
  const bitDepths = [reader.ue(), reader.ue()]
  const orderBits = reader.ue()
  if (chroma > 3 || orderBits > 12 || bitDepths.some((depth) => depth > 8)) return null
  const written = reader.flag() ? subLayers + 1 : 1
  const layers = Array.from({ length: written }, () => {
    const buffer = reader.ue()
    const from = reader.position
    const depth = reader.ue()
    const to = reader.position
    reader.skipUe(1)
    return { buffer, depth, from, to }
  })
  if (layers.some(({ buffer, depth }) => buffer > 15 || depth > buffer)) return null
  const replacements = layers
    .filter(({ depth }) => depth !== 0)
    .map(({ from, to }) => ({ from, to, bits: ueBits(0) }))
  return replacements.length === 0 ? UNCHANGED : { action: 'changed', replacements }
}

function isSequenceSet(codec: MediaVideoCodec, nal: Uint8Array): boolean {
  const [first = 0, second = 0] = nal
  if (codec === 'h264') return (first & 0x1f) === H264_SEQUENCE_SET
  const layer = ((first & 1) << 5) | (second >> 3)
  return ((first >> 1) & 0x3f) === H265_SEQUENCE_SET && layer === 0
}

/** One sequence set (NAL header included, no start code) that states "no reordering". */
export function withoutReordering(
  codec: MediaVideoCodec,
  nal: Uint8Array,
): MediaResult<RewrittenSet> {
  if (nal.byteLength > PARAMETER_SET_MAX_BYTES) return refused('too-large')
  if (!isSequenceSet(codec, nal)) return refused('not-a-sequence-set')
  const raw = unescapeNal(nal)
  const length = payloadBits(raw)
  if (length === null) return refused('malformed')
  const reader = new BitReader(raw, length)
  const plan = codec === 'h264' ? planH264(reader) : planH265(reader)
  // H.264 is read to its last field: anything left over means the fields were not what they seemed.
  if (reader.overrun || (codec === 'h264' && reader.position !== length)) {
    return refused('malformed')
  }
  if (plan === null) return refused('malformed')
  if (plan.action === 'unchanged') return taken({ action: 'unchanged', nal })
  return taken({ action: plan.action, nal: replaceBits(raw, length, plan.replacements) })
}

/** The parameter sets of a config: sequence sets rewritten, every other set handed back as it is. */
export function withoutReorderingInSets(
  codec: MediaVideoCodec,
  parameterSets: readonly Uint8Array[],
): MediaResult<RewrittenSets> {
  let action: ReorderingAction | null = null
  const rewritten: Uint8Array[] = []
  for (const set of parameterSets) {
    if (!isSequenceSet(codec, set)) {
      rewritten.push(set)
      continue
    }
    const result = withoutReordering(codec, set)
    if (!result.ok) return result
    action = action === null || action === 'unchanged' ? result.value.action : action
    rewritten.push(result.value.nal)
  }
  if (action === null) return refused('not-a-sequence-set')
  return taken({ action, parameterSets: rewritten })
}
