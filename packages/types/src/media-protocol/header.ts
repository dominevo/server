/**
 * The binary message: a header, then the payload. Big-endian.
 *
 * | Offset | Type | Field |
 * | --- | --- | --- |
 * | 0 | u8 | kind (`MEDIA_KIND_CODES`) |
 * | 1 | u8 | flags: 1 keyframe, 2 discontinuity, 4 burst, 8 still, 16 more pieces follow |
 * | 2 | u16 | header length: where the payload starts |
 * | 4 | u32 | sequence number of the stream: grows with every message, over all kinds |
 * | 8 | u32 | time in ms on the stream's own timeline; voice: since `talk.start` |
 * | 12 | u16 | presentation minus decode time, 0 in v1 |
 * | 14 | u16 | epoch: which config |
 * | 16 | u16 | run: which source and position |
 * | 18 | u16 | stream |
 *
 * A later version may add fields at the end of the header, flag bits and kinds. A reader steps over
 * the fields by the header length, ignores the bits, and skips a message of an unknown kind.
 */
import {
  MEDIA_FILLER_CODE,
  MEDIA_HEADER_BYTES,
  MEDIA_KIND_CODES,
  MEDIA_KIND_MAX_BYTES,
  MEDIA_PIECE_MAX_BYTES,
  type MediaKind,
  travelsInPieces,
} from './limits.js'
import {
  type MediaRefusalReason,
  type MediaResult,
  refused,
  requireInteger,
  taken,
  viewOf,
} from './result.js'

export interface MediaFlags {
  readonly keyframe: boolean
  /** The time or the source jumped before this message. */
  readonly discontinuity: boolean
  /** Decode, do not show. */
  readonly burst: boolean
  /** Show, do not play. */
  readonly still: boolean
  /** More pieces of the same message follow. */
  readonly more: boolean
}

export interface MediaHeader {
  readonly kind: MediaKind
  readonly flags: MediaFlags
  readonly seq: number
  readonly timeMs: number
  readonly ptsMinusDtsMs: number
  readonly epoch: number
  readonly run: number
  readonly stream: number
}

export interface MediaMessage {
  readonly header: MediaHeader
  readonly payload: Uint8Array
}

/** What a sender fills in. `more` belongs to the splitter. */
export interface MediaHeaderInput extends Omit<MediaHeader, 'flags' | 'ptsMinusDtsMs'> {
  readonly flags?: Partial<Omit<MediaFlags, 'more'>>
  readonly ptsMinusDtsMs?: number
}

const FLAG_BITS: Readonly<Record<keyof MediaFlags, number>> = {
  keyframe: 1,
  discontinuity: 2,
  burst: 4,
  still: 8,
  more: 16,
}
const U16 = 0x1_0000
const U32 = 0x1_0000_0000

function kindOf(code: number): MediaKind | null {
  switch (code) {
    case MEDIA_KIND_CODES['video-config']:
      return 'video-config'
    case MEDIA_KIND_CODES['video-unit']:
      return 'video-unit'
    case MEDIA_KIND_CODES['audio-config']:
      return 'audio-config'
    case MEDIA_KIND_CODES['audio-frame']:
      return 'audio-frame'
    case MEDIA_KIND_CODES.still:
      return 'still'
    case MEDIA_KIND_CODES.voice:
      return 'voice'
    case MEDIA_KIND_CODES.values:
      return 'values'
    default:
      return null
  }
}

function flagByte(flags: MediaHeaderInput['flags'], more: boolean): number {
  return (
    (flags?.keyframe === true ? FLAG_BITS.keyframe : 0) |
    (flags?.discontinuity === true ? FLAG_BITS.discontinuity : 0) |
    (flags?.burst === true ? FLAG_BITS.burst : 0) |
    (flags?.still === true ? FLAG_BITS.still : 0) |
    (more ? FLAG_BITS.more : 0)
  )
}

/** A counter goes round at its width; a negative or broken one is a bug of the sender. */
const counter = (name: string, value: number, size: number): number =>
  requireInteger(name, value, 0, Number.MAX_SAFE_INTEGER) % size

/** A run number as it is on the wire, in the header and in the `run` message alike. */
export const wrapMediaRun = (run: number): number => counter('run', run, U16)

/** One message on the carrier, at most `MEDIA_PIECE_MAX_BYTES` with its header. */
export function encodeMediaPiece(
  header: MediaHeaderInput,
  payload: Uint8Array,
  more: boolean,
): Uint8Array {
  requireInteger(`${header.kind} payload`, payload.byteLength, 1, MEDIA_KIND_MAX_BYTES[header.kind])
  if (more && !travelsInPieces(header.kind)) {
    throw new RangeError(`media protocol: ${header.kind} never travels in pieces`)
  }
  const size = MEDIA_HEADER_BYTES + payload.byteLength
  const bytes = new Uint8Array(requireInteger('message', size, 1, MEDIA_PIECE_MAX_BYTES))
  const view = viewOf(bytes)
  view.setUint8(0, MEDIA_KIND_CODES[header.kind])
  view.setUint8(1, flagByte(header.flags, more))
  view.setUint16(2, MEDIA_HEADER_BYTES)
  view.setUint32(4, counter('seq', header.seq, U32))
  view.setUint32(8, counter('timeMs', header.timeMs, U32))
  view.setUint16(12, requireInteger('ptsMinusDtsMs', header.ptsMinusDtsMs ?? 0, 0, U16 - 1))
  view.setUint16(14, counter('epoch', header.epoch, U16))
  view.setUint16(16, wrapMediaRun(header.run))
  view.setUint16(18, requireInteger('stream', header.stream, 1, U16 - 1))
  bytes.set(payload, MEDIA_HEADER_BYTES)
  return bytes
}

/** One message that fits the carrier as it is; `encodeMediaPieces` takes any size. */
export const encodeMediaMessage = (header: MediaHeaderInput, payload: Uint8Array): Uint8Array =>
  encodeMediaPiece(header, payload, false)

/** Bytes that mean nothing, for the page to skip: a header of kind 7, then `payload`. */
export function encodeMediaFiller(stream: number, payload: Uint8Array): Uint8Array {
  const size = MEDIA_HEADER_BYTES + payload.byteLength
  const bytes = new Uint8Array(requireInteger('filler', size, 1, MEDIA_PIECE_MAX_BYTES))
  const view = viewOf(bytes)
  view.setUint8(0, MEDIA_FILLER_CODE)
  view.setUint16(2, MEDIA_HEADER_BYTES)
  view.setUint16(18, requireInteger('stream', stream, 1, U16 - 1))
  bytes.set(payload, MEDIA_HEADER_BYTES)
  return bytes
}

/** A message whose header could be read. With a `refusal` the payload must not be used. */
export interface ReadMessage extends MediaMessage {
  readonly refusal: MediaRefusalReason | null
}

function payloadRefusal(
  bytes: Uint8Array,
  headerLength: number,
  kind: MediaKind,
  more: boolean,
): MediaRefusalReason | null {
  if (headerLength < MEDIA_HEADER_BYTES) return 'bad-header-length'
  if (headerLength > bytes.byteLength) return 'truncated'
  if (headerLength === bytes.byteLength) return 'empty'
  if (bytes.byteLength > MEDIA_PIECE_MAX_BYTES) return 'too-large'
  if (bytes.byteLength - headerLength > MEDIA_KIND_MAX_BYTES[kind]) return 'too-large'
  return more && !travelsInPieces(kind) ? 'malformed' : null
}

/** Tells a message that names its stream, kind and number, but cannot be used, from an unreadable one. */
export function readMediaMessage(bytes: Uint8Array): MediaResult<ReadMessage> {
  if (bytes.byteLength < MEDIA_HEADER_BYTES) return refused('truncated')
  const view = viewOf(bytes)
  const kind = kindOf(view.getUint8(0))
  if (kind === null) return refused('unknown-kind')
  const stream = view.getUint16(18)
  if (stream === 0) return refused('malformed')
  const bits = view.getUint8(1)
  const flags: MediaFlags = {
    keyframe: (bits & FLAG_BITS.keyframe) !== 0,
    discontinuity: (bits & FLAG_BITS.discontinuity) !== 0,
    burst: (bits & FLAG_BITS.burst) !== 0,
    still: (bits & FLAG_BITS.still) !== 0,
    more: (bits & FLAG_BITS.more) !== 0,
  }
  const headerLength = view.getUint16(2)
  return taken({
    header: {
      kind,
      flags,
      seq: view.getUint32(4),
      timeMs: view.getUint32(8),
      ptsMinusDtsMs: view.getUint16(12),
      epoch: view.getUint16(14),
      run: view.getUint16(16),
      stream,
    },
    payload: bytes.subarray(headerLength),
    refusal: payloadRefusal(bytes, headerLength, kind, flags.more),
  })
}

/** Reads one message, or one piece of a message. The payload is a view, not a copy. */
export function decodeMediaMessage(bytes: Uint8Array): MediaResult<MediaMessage> {
  const read = readMediaMessage(bytes)
  if (!read.ok) return read
  const { header, payload, refusal } = read.value
  return refusal === null ? taken({ header, payload }) : refused(refusal)
}
