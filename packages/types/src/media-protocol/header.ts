/**
 * The binary message: a header, then the payload. Big-endian.
 *
 * | Offset | Type | Field |
 * | --- | --- | --- |
 * | 0 | u8 | kind (`MEDIA_KIND_CODES`) |
 * | 1 | u8 | flags: 1 keyframe, 2 discontinuity, 4 burst, 8 still, 16 more pieces follow |
 * | 2 | u16 | header length: where the payload starts |
 * | 4 | u32 | sequence number of the stream |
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
  MEDIA_HEADER_BYTES,
  MEDIA_KIND_CODES,
  MEDIA_KIND_MAX_BYTES,
  type MediaKind,
} from './limits.js'
import { type MediaResult, refused, requireInteger, taken, viewOf } from './result.js'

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

/** One message on the carrier. The size is NOT checked against the piece limit: `encodeMediaPieces` is. */
export function encodeMediaPiece(
  header: MediaHeaderInput,
  payload: Uint8Array,
  more: boolean,
): Uint8Array {
  requireInteger(`${header.kind} payload`, payload.byteLength, 1, MEDIA_KIND_MAX_BYTES[header.kind])
  const bytes = new Uint8Array(MEDIA_HEADER_BYTES + payload.byteLength)
  const view = viewOf(bytes)
  view.setUint8(0, MEDIA_KIND_CODES[header.kind])
  view.setUint8(1, flagByte(header.flags, more))
  view.setUint16(2, MEDIA_HEADER_BYTES)
  view.setUint32(4, counter('seq', header.seq, U32))
  view.setUint32(8, counter('timeMs', header.timeMs, U32))
  view.setUint16(12, requireInteger('ptsMinusDtsMs', header.ptsMinusDtsMs ?? 0, 0, U16 - 1))
  view.setUint16(14, counter('epoch', header.epoch, U16))
  view.setUint16(16, counter('run', header.run, U16))
  view.setUint16(18, requireInteger('stream', header.stream, 1, U16 - 1))
  bytes.set(payload, MEDIA_HEADER_BYTES)
  return bytes
}

export const encodeMediaMessage = (header: MediaHeaderInput, payload: Uint8Array): Uint8Array =>
  encodeMediaPiece(header, payload, false)

/** Reads one message, or one piece of a message. The payload is a view, not a copy. */
export function decodeMediaMessage(bytes: Uint8Array): MediaResult<MediaMessage> {
  if (bytes.byteLength < MEDIA_HEADER_BYTES) return refused('truncated')
  const view = viewOf(bytes)
  const headerLength = view.getUint16(2)
  if (headerLength < MEDIA_HEADER_BYTES) return refused('bad-header-length')
  if (headerLength > bytes.byteLength) return refused('truncated')
  const kind = kindOf(view.getUint8(0))
  if (kind === null) return refused('unknown-kind')
  const payload = bytes.subarray(headerLength)
  if (payload.byteLength === 0) return refused('empty')
  if (payload.byteLength > MEDIA_KIND_MAX_BYTES[kind]) return refused('too-large')
  const stream = view.getUint16(18)
  if (stream === 0) return refused('malformed')
  const flags = view.getUint8(1)
  return taken({
    header: {
      kind,
      flags: {
        keyframe: (flags & FLAG_BITS.keyframe) !== 0,
        discontinuity: (flags & FLAG_BITS.discontinuity) !== 0,
        burst: (flags & FLAG_BITS.burst) !== 0,
        still: (flags & FLAG_BITS.still) !== 0,
        more: (flags & FLAG_BITS.more) !== 0,
      },
      seq: view.getUint32(4),
      timeMs: view.getUint32(8),
      ptsMinusDtsMs: view.getUint16(12),
      epoch: view.getUint16(14),
      run: view.getUint16(16),
      stream,
    },
    payload,
  })
}
