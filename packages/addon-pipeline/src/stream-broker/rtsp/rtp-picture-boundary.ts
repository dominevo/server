/**
 * Where one picture ends and the next begins, read from the RTP packets
 * themselves (D1245).
 *
 * The RTP marker alone is not the answer: some cameras set it on every slice,
 * some never set it, and the parameter sets and SEI that belong to the NEXT
 * picture often carry the previous picture's timestamp. So a boundary is the
 * first of these after slice data:
 *
 *  - a NAL that can only PRECEDE a picture (parameter sets, prefix SEI, access
 *    unit delimiter);
 *  - slice data under another RTP timestamp;
 *  - after a marker, slice data that says it is the first of its picture.
 *
 * Everything else belongs to the picture in progress: further slices, FU
 * fragments, suffix SEI, a marker in the middle of a picture. When in doubt the
 * packet CONTINUES the picture, because the reader of this (`PictureGate`) may
 * only cut at a boundary.
 */
import {
  H264_NAL_FUA,
  H264_NAL_TYPE_MASK,
  H265_NAL_FU,
  H265_NAL_TYPE_MASK,
  H265_NAL_TYPE_SHIFT,
  RTP_HEADER_SIZE,
} from './rtsp-types.js'

export type PictureCodec = 'h264' | 'h265'

/** What one packet means to the picture it belongs to. */
export interface PacketRole {
  /** First packet of a picture, its parameter sets and SEI included. */
  readonly startsUnit: boolean
  /** First packet with slice data of a picture. */
  readonly startsPicture: boolean
  /**
   * With `startsPicture`: a decoder can start here. An IDR or IRAP, an I picture
   * after an SPS, or a picture whose SEI declares a recovery point: a stream with
   * intra refresh has no other sign.
   */
  readonly randomAccess: boolean
  /** With `randomAccess`: pictures that refer BEHIND it may follow (H.265 CRA and BLA). */
  readonly leadingMayFollow: boolean
  /** With `startsPicture`: refers to pictures before the last random access point (H.265 RASL). */
  readonly skippedLeading: boolean
  /** With `startsPicture`: precedes the random access point on screen (H.265 RASL and RADL). */
  readonly leading: boolean
  /** With `startsPicture`: its first slice came right after an SPS. */
  readonly afterParameterSets: boolean
}

type NalKind = 'prefix' | 'slice' | 'other'

/** One NAL, or the fragment of one, as found in a packet. */
interface CarriedNal {
  readonly type: number
  /** False for every fragment of a NAL but its first. */
  readonly opens: boolean
  /** The bytes after the NAL header; empty for a non-opening fragment. */
  readonly body: Buffer
}

const CONTINUES: PacketRole = {
  startsUnit: false,
  startsPicture: false,
  randomAccess: false,
  leadingMayFollow: false,
  skippedLeading: false,
  leading: false,
  afterParameterSets: false,
}
const EMPTY: Buffer = Buffer.alloc(0)
const EMULATION_PREVENTION = Buffer.from([0, 0, 3])

const H264_IDR = 5
const H264_SEI = 6
const H264_SPS = 7
const H264_STAP_A = 24
const H265_AP = 48
const H265_FIRST_NON_SLICE = 32
const H265_CRA = 21
const H265_SPS = 33
const H265_PREFIX_SEI = 39
/** `payloadType` of the recovery point SEI message, the same in both codecs. */
const SEI_RECOVERY_POINT = 6

/** The video codec an SDP declares, or null for one this module cannot read. */
export function pictureCodecOf(sdp: string): PictureCodec | null {
  const video = /^m=video[^]*?(?=^m=|$(?![^]))/m.exec(sdp)?.[0] ?? ''
  const name = /^a=rtpmap:\d+\s+([^/\s]+)\//m.exec(video)?.[1]?.toUpperCase()
  if (name === 'H264') return 'h264'
  if (name === 'H265' || name === 'HEVC') return 'h265'
  return null
}

/** Where the RTP payload starts, past CSRCs and a header extension; the length when malformed. */
function payloadOffset(rtp: Buffer): number {
  if (rtp.length < RTP_HEADER_SIZE) return rtp.length
  const first = rtp[0] ?? 0
  const offset = RTP_HEADER_SIZE + (first & 0x0f) * 4
  if ((first & 0x10) === 0) return offset
  if (rtp.length < offset + 4) return rtp.length
  return offset + 4 + rtp.readUInt16BE(offset + 2) * 4
}

function nalHeaderBytes(codec: PictureCodec): number {
  return codec === 'h264' ? 1 : 2
}

function nalTypeOf(codec: PictureCodec, first: number): number {
  return codec === 'h264'
    ? first & H264_NAL_TYPE_MASK
    : (first >> H265_NAL_TYPE_SHIFT) & H265_NAL_TYPE_MASK
}

function aggregated(codec: PictureCodec, payload: Buffer): readonly CarriedNal[] {
  const header = nalHeaderBytes(codec)
  const nals: CarriedNal[] = []
  let offset = header
  while (offset + 2 < payload.length) {
    const size = payload.readUInt16BE(offset)
    const nal = payload.subarray(offset + 2, offset + 2 + size)
    if (nal.length === 0) break
    nals.push({ type: nalTypeOf(codec, nal[0] ?? 0), opens: true, body: nal.subarray(header) })
    offset += 2 + size
  }
  return nals
}

function carriedNals(codec: PictureCodec, payload: Buffer): readonly CarriedNal[] {
  const header = nalHeaderBytes(codec)
  if (payload.length <= header) return []
  const type = nalTypeOf(codec, payload[0] ?? 0)
  if (type === (codec === 'h264' ? H264_STAP_A : H265_AP)) return aggregated(codec, payload)
  if (type === (codec === 'h264' ? H264_NAL_FUA : H265_NAL_FU)) {
    const fu = payload[header] ?? 0
    const opens = (fu & 0x80) !== 0
    return [
      {
        type: fu & (codec === 'h264' ? H264_NAL_TYPE_MASK : H265_NAL_TYPE_MASK),
        opens,
        body: opens ? payload.subarray(header + 1) : EMPTY,
      },
    ]
  }
  return [{ type, opens: true, body: payload.subarray(header) }]
}

function kindOf(codec: PictureCodec, type: number): NalKind {
  if (codec === 'h264') {
    if (type >= 1 && type <= H264_IDR) return 'slice'
    return type >= 6 && type <= 9 ? 'prefix' : 'other'
  }
  if (type < H265_FIRST_NON_SLICE) return 'slice'
  return type <= 35 || type === 39 ? 'prefix' : 'other'
}

/** `first_mb_in_slice == 0` (H.264) and `first_slice_segment_in_pic_flag` (H.265): one bit. */
function isFirstSlice(nal: CarriedNal): boolean {
  return nal.opens && ((nal.body[0] ?? 0) & 0x80) !== 0
}

/**
 * H.264 `slice_type` of a FIRST slice says I or SI. `first_mb_in_slice` is then
 * the single bit 1, so the Exp-Golomb code of the type starts at bit 1.
 */
function isIntraSlice(body: Buffer): boolean {
  const bits = ((body[0] ?? 0) << 8) | (body[1] ?? 0)
  let zeros = 0
  while (zeros < 4 && (bits & (0x4000 >> zeros)) === 0) zeros += 1
  if (zeros === 4) return false
  const value = ((bits >> (14 - 2 * zeros)) & ((1 << (zeros + 1)) - 1)) - 1
  return value % 5 === 2 || value % 5 === 4
}

/** The SEI body without its emulation prevention bytes, which the message sizes do not count. */
function unescaped(body: Buffer): Buffer {
  if (body.indexOf(EMULATION_PREVENTION) < 0) return body
  return Buffer.from(
    body.filter((byte, i) => !(byte === 3 && body[i - 1] === 0 && body[i - 2] === 0)),
  )
}

/** Whether an SEI NAL carries a recovery point message. One cut short by fragmentation is read as far as it goes. */
function hasRecoveryPoint(body: Buffer): boolean {
  const sei = unescaped(body)
  let offset = 0
  const varSize = (): number => {
    let value = 0
    while (sei[offset] === 0xff) {
      value += 0xff
      offset += 1
    }
    value += sei[offset] ?? 0
    offset += 1
    return value
  }
  // The last byte is the trailing bits, so a message needs two more.
  while (offset + 2 < sei.length) {
    if (varSize() === SEI_RECOVERY_POINT) return true
    const size = varSize()
    offset += size
  }
  return false
}

/** Follows one RTP stream, packet by packet, and names the role of each. */
export class PictureBoundaryTracker {
  /** RTP timestamp of the slice data last seen; null before any. */
  private sliceTimestamp: number | null = null
  /** A marker ended the slice data last seen. */
  private markerSeen = false
  /** A unit was opened by a prefix NAL and no slice of it arrived yet. */
  private prefixOpen = false
  private prefixHasSps = false
  private prefixHasRecoveryPoint = false

  constructor(private readonly codec: PictureCodec) {}

  classify(rtp: Buffer, marker: boolean): PacketRole {
    const offset = payloadOffset(rtp)
    if (offset >= rtp.length) return CONTINUES
    const timestamp = rtp.readUInt32BE(4)
    if (this.isLaterFragment(rtp, offset, timestamp)) {
      if (marker) this.markerSeen = true
      return CONTINUES
    }
    let role = CONTINUES
    for (const nal of carriedNals(this.codec, rtp.subarray(offset))) {
      const next = this.takeNal(nal, timestamp)
      // One packet carries NALs of one picture, so the first answer of each kind stands.
      role = {
        ...(role.startsPicture ? role : next),
        startsUnit: role.startsUnit || next.startsUnit,
      }
    }
    if (marker && !this.prefixOpen) this.markerSeen = true
    return role
  }

  /**
   * A fragment after the first, of the picture in progress: almost every packet
   * of a camera. Answered from three bytes, with nothing allocated, because
   * this runs per packet and per client.
   */
  private isLaterFragment(rtp: Buffer, offset: number, timestamp: number): boolean {
    if (this.prefixOpen || timestamp !== this.sliceTimestamp) return false
    const fragmented = this.codec === 'h264' ? H264_NAL_FUA : H265_NAL_FU
    if (nalTypeOf(this.codec, rtp[offset] ?? 0) !== fragmented) return false
    const fu = rtp[offset + nalHeaderBytes(this.codec)] ?? 0
    return (fu & 0x80) === 0
  }

  private takeNal(nal: CarriedNal, timestamp: number): PacketRole {
    const kind = kindOf(this.codec, nal.type)
    if (kind === 'slice') return this.takeSlice(nal, timestamp)
    const outsidePicture =
      this.sliceTimestamp === null || (this.markerSeen && timestamp !== this.sliceTimestamp)
    if (kind === 'other' && !outsidePicture) return CONTINUES
    const startsUnit = !this.prefixOpen
    if (startsUnit) {
      this.prefixHasSps = false
      this.prefixHasRecoveryPoint = false
    }
    this.prefixOpen = true
    const h264 = this.codec === 'h264'
    if (nal.type === (h264 ? H264_SPS : H265_SPS)) this.prefixHasSps = true
    if (
      nal.opens &&
      nal.type === (h264 ? H264_SEI : H265_PREFIX_SEI) &&
      hasRecoveryPoint(nal.body)
    ) {
      this.prefixHasRecoveryPoint = true
    }
    return { ...CONTINUES, startsUnit }
  }

  private takeSlice(nal: CarriedNal, timestamp: number): PacketRole {
    const first = isFirstSlice(nal)
    const afterPrefix = this.prefixOpen
    const startsPicture =
      afterPrefix ||
      this.sliceTimestamp === null ||
      timestamp !== this.sliceTimestamp ||
      (this.markerSeen && first)
    const afterParameterSets = afterPrefix && this.prefixHasSps && first
    const recoveryPoint = afterPrefix && this.prefixHasRecoveryPoint && first
    const intraAfterSps = afterParameterSets && isIntraSlice(nal.body)
    this.sliceTimestamp = timestamp
    this.prefixOpen = false
    if (!startsPicture) return CONTINUES
    this.markerSeen = false
    return {
      startsUnit: !afterPrefix,
      startsPicture,
      afterParameterSets,
      ...this.pictureKind(nal.type, first, recoveryPoint, intraAfterSps),
    }
  }

  private pictureKind(
    type: number,
    first: boolean,
    recoveryPoint: boolean,
    intraAfterSps: boolean,
  ): Omit<PacketRole, 'startsUnit' | 'startsPicture' | 'afterParameterSets'> {
    if (this.codec === 'h264') {
      return {
        randomAccess: recoveryPoint || (first && (type === H264_IDR || intraAfterSps)),
        leadingMayFollow: false,
        skippedLeading: false,
        leading: false,
      }
    }
    const leading = type >= 6 && type <= 9
    return {
      randomAccess: (recoveryPoint && !leading) || (first && type >= 16 && type <= H265_CRA),
      leadingMayFollow: (type >= 16 && type <= 18) || type === H265_CRA,
      skippedLeading: type === 8 || type === 9,
      leading,
    }
  }
}

/**
 * The same roles for a stream this module cannot read (no codec in the SDP):
 * the marker and the timestamp bound a picture, and the caller's keyframe flag
 * is the only random access point.
 */
export class OpaqueBoundaryTracker {
  private timestamp: number | null = null
  private markerSeen = false

  classify(rtp: Buffer, marker: boolean, keyframeStart: boolean): PacketRole {
    const timestamp = rtp.length >= RTP_HEADER_SIZE ? rtp.readUInt32BE(4) : this.timestamp
    const starts =
      keyframeStart || this.markerSeen || this.timestamp === null || timestamp !== this.timestamp
    this.timestamp = timestamp
    this.markerSeen = marker
    return {
      ...CONTINUES,
      startsUnit: starts,
      startsPicture: starts,
      randomAccess: keyframeStart,
    }
  }
}
