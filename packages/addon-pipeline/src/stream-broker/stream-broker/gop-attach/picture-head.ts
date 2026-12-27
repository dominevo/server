/**
 * What the HEAD of one access unit says: its parameter sets and the first slice.
 *
 * The walk stops at the first slice, so a picture costs its parameter sets and SEI, never its
 * pixels. Everything here is pure and refuses nothing: a field that cannot be read is absent.
 */

export type GopVideoCodec = 'h264' | 'h265'

/** The H.264 SPS fields needed to read a slice's picture order count, and what it states. */
export interface H264SpsFacts {
  readonly profileIdc: number
  readonly separateColourPlane: boolean
  readonly frameNumBits: number
  readonly pocType: number
  /** `0` unless `pocType` is 0. */
  readonly pocLsbBits: number
  readonly frameMbsOnly: boolean
  /** The picture as shown: the coded size without the cropped edge. */
  readonly width: number
  readonly height: number
  /** `max_num_reorder_frames`, or `null` when the camera left it out. */
  readonly reorderFrames: number | null
}

/** What an H.265 sequence parameter set always states. */
export interface H265SpsFacts {
  /** The picture as shown: the coded size without the cropped edge. */
  readonly width: number
  readonly height: number
  /** `sps_max_num_reorder_pics` of the highest sub-layer. */
  readonly reorderPictures: number
}

export interface PictureHead {
  readonly sps: Buffer | null
  readonly hasPps: boolean
  /** The first slice NAL, header byte included; its end is not looked for. */
  readonly slice: Buffer | null
}

const START_CODE = Buffer.from([0, 0, 1])
const H264_SPS = 7
const H264_PPS = 8
const H265_SPS = 33
const H265_PPS = 34
/** Profiles whose SPS carries the chroma and scaling-list fields. */
const HIGH_PROFILES: ReadonlySet<number> = new Set([
  44, 83, 86, 100, 110, 118, 122, 128, 134, 135, 138, 139, 244,
])
/** Slice-header bytes ever read: enough for `pic_order_cnt_lsb` at every field's widest. */
const SLICE_HEADER_BYTES = 40

export function videoCodecOf(codec: string | undefined): GopVideoCodec {
  const name = codec?.toLowerCase() ?? ''
  return name.includes('265') || name.includes('hevc') ? 'h265' : 'h264'
}

export function nalTypeOf(nal: Buffer, codec: GopVideoCodec): number {
  const first = nal[0] ?? 0
  return codec === 'h264' ? first & 0x1f : (first >> 1) & 0x3f
}

function isSlice(type: number, codec: GopVideoCodec): boolean {
  return codec === 'h264' ? type >= 1 && type <= 5 : type <= 31
}

/** Offset of the first byte after the next start code, or `-1`. */
function nextNal(data: Buffer, from: number): number {
  const at = data.indexOf(START_CODE, from)
  return at < 0 ? -1 : at + START_CODE.length
}

export function readPictureHead(annexB: Buffer, codec: GopVideoCodec): PictureHead {
  let sps: Buffer | null = null
  let hasPps = false
  let at = nextNal(annexB, 0)
  while (at >= 0 && at < annexB.length) {
    const type = nalTypeOf(annexB.subarray(at, at + 1), codec)
    if (isSlice(type, codec)) return { sps, hasPps, slice: annexB.subarray(at) }
    const next = nextNal(annexB, at)
    if (type === (codec === 'h264' ? H264_SPS : H265_SPS)) {
      sps = annexB.subarray(at, next < 0 ? annexB.length : next - START_CODE.length)
    }
    if (type === (codec === 'h264' ? H264_PPS : H265_PPS)) hasPps = true
    at = next
  }
  return { sps, hasPps, slice: null }
}

/**
 * Whether this slice is the FIRST of its picture. A keyframe whose first slice is missing was
 * joined halfway: it carries the keyframe flag and does not decode.
 */
export function opensPicture(slice: Buffer, codec: GopVideoCodec): boolean {
  // H.264: `first_mb_in_slice` is ue(v), and 0 is the single bit `1`. H.265: a flag.
  const byte = slice[codec === 'h264' ? 1 : 2] ?? 0
  return (byte & 0x80) !== 0
}

/** Bits of a NAL with its emulation-prevention bytes removed. Reading past the end throws. */
class NalBits {
  private readonly bytes: Buffer
  private position = 0

  constructor(nal: Buffer) {
    const out = Buffer.alloc(nal.length)
    let length = 0
    let zeros = 0
    for (const byte of nal) {
      if (zeros >= 2 && byte === 3) {
        zeros = 0
        continue
      }
      out[length++] = byte
      zeros = byte === 0 ? zeros + 1 : 0
    }
    this.bytes = out.subarray(0, length)
  }

  u(count: number): number {
    let value = 0
    for (let i = 0; i < count; i++) {
      const byte = this.bytes[this.position >> 3]
      if (byte === undefined) throw new RangeError('NAL ended inside a field')
      value = value * 2 + ((byte >> (7 - (this.position & 7))) & 1)
      this.position += 1
    }
    return value
  }

  flag(): boolean {
    return this.u(1) === 1
  }

  ue(): number {
    let zeros = 0
    while (this.u(1) === 0) {
      zeros += 1
      if (zeros > 32) throw new RangeError('not an Exp-Golomb code')
    }
    return 2 ** zeros - 1 + this.u(zeros)
  }

  se(): number {
    const code = this.ue()
    return code % 2 === 1 ? (code + 1) / 2 : -code / 2
  }
}

/** Run a parser over bytes from a camera: what cannot be read is `null`, never a guess. */
function readOrNull<T>(read: () => T): T | null {
  try {
    return read()
  } catch (err) {
    if (err instanceof RangeError) return null
    throw err
  }
}

function skipScalingList(bits: NalBits, size: number): void {
  let last = 8
  let next = 8
  for (let i = 0; i < size; i++) {
    if (next !== 0) next = (last + bits.se() + 256) % 256
    last = next === 0 ? last : next
  }
}

function skipHrd(bits: NalBits): void {
  const count = bits.ue() + 1
  bits.u(8)
  for (let i = 0; i < count; i++) {
    bits.ue()
    bits.ue()
    bits.u(1)
  }
  bits.u(20)
}

/** `max_num_reorder_frames` from the VUI that starts here, or `null` when it is not stated. */
function readVuiReorder(bits: NalBits): number | null {
  if (bits.flag() && bits.u(8) === 255) bits.u(32)
  if (bits.flag()) bits.u(1)
  if (bits.flag()) {
    bits.u(4)
    if (bits.flag()) bits.u(24)
  }
  if (bits.flag()) {
    bits.ue()
    bits.ue()
  }
  if (bits.flag()) bits.u(65)
  const nalHrd = bits.flag()
  if (nalHrd) skipHrd(bits)
  const vclHrd = bits.flag()
  if (vclHrd) skipHrd(bits)
  if (nalHrd || vclHrd) bits.u(1)
  bits.u(1)
  if (!bits.flag()) return null
  bits.u(1)
  for (let i = 0; i < 4; i++) bits.ue()
  return bits.ue()
}

/** The cropped edge, in pixels: stated in chroma samples (4:2:0 = 1, 4:2:2 = 2), and per field. */
function readCrop(
  bits: NalBits,
  chroma: number,
  fieldFactor: number,
): { readonly width: number; readonly height: number } {
  if (!bits.flag()) return { width: 0, height: 0 }
  const across = bits.ue() + bits.ue()
  const down = bits.ue() + bits.ue()
  return {
    width: across * (chroma === 1 || chroma === 2 ? 2 : 1),
    height: down * (chroma === 1 ? 2 : 1) * fieldFactor,
  }
}

export function readH264Sps(sps: Buffer): H264SpsFacts | null {
  return readOrNull(() => {
    const bits = new NalBits(sps)
    bits.u(8)
    const profileIdc = bits.u(8)
    bits.u(16)
    bits.ue()
    let separateColourPlane = false
    let chroma = 1
    if (HIGH_PROFILES.has(profileIdc)) {
      chroma = bits.ue()
      if (chroma === 3) separateColourPlane = bits.flag()
      bits.ue()
      bits.ue()
      bits.u(1)
      if (bits.flag()) {
        for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) {
          if (bits.flag()) skipScalingList(bits, i < 6 ? 16 : 64)
        }
      }
    }
    const frameNumBits = bits.ue() + 4
    const pocType = bits.ue()
    let pocLsbBits = 0
    if (pocType === 0) pocLsbBits = bits.ue() + 4
    else if (pocType === 1) {
      bits.u(1)
      bits.se()
      bits.se()
      const count = bits.ue()
      for (let i = 0; i < count; i++) bits.se()
    }
    bits.ue()
    bits.u(1)
    const widthInBlocks = bits.ue() + 1
    const heightInMapUnits = bits.ue() + 1
    const frameMbsOnly = bits.flag()
    if (!frameMbsOnly) bits.u(1)
    bits.u(1)
    const fieldFactor = frameMbsOnly ? 1 : 2
    const cropped = readCrop(bits, separateColourPlane ? 0 : chroma, fieldFactor)
    // The fields above are already known: a VUI cut short must not take them with it.
    const reorderFrames = readOrNull(() => (bits.flag() ? readVuiReorder(bits) : null))
    return {
      profileIdc,
      separateColourPlane,
      frameNumBits,
      pocType,
      pocLsbBits,
      frameMbsOnly,
      width: widthInBlocks * 16 - cropped.width,
      height: heightInMapUnits * 16 * fieldFactor - cropped.height,
      reorderFrames,
    }
  })
}

export function readH265Sps(sps: Buffer): H265SpsFacts | null {
  return readOrNull(() => {
    const bits = new NalBits(sps)
    bits.u(16)
    bits.u(4)
    const maxSubLayer = bits.u(3)
    bits.u(1)
    bits.u(96)
    const layers: { readonly profile: boolean; readonly level: boolean }[] = []
    for (let i = 0; i < maxSubLayer; i++) layers.push({ profile: bits.flag(), level: bits.flag() })
    if (maxSubLayer > 0) for (let i = maxSubLayer; i < 8; i++) bits.u(2)
    for (const layer of layers) {
      if (layer.profile) bits.u(88)
      if (layer.level) bits.u(8)
    }
    bits.ue()
    const chroma = bits.ue()
    const separateColourPlane = chroma === 3 && bits.flag()
    const codedWidth = bits.ue()
    const codedHeight = bits.ue()
    const cropped = readCrop(bits, separateColourPlane ? 0 : chroma, 1)
    bits.ue()
    bits.ue()
    bits.ue()
    let reorder = 0
    for (let i = bits.flag() ? 0 : maxSubLayer; i <= maxSubLayer; i++) {
      bits.ue()
      reorder = bits.ue()
      bits.ue()
    }
    return {
      width: codedWidth - cropped.width,
      height: codedHeight - cropped.height,
      reorderPictures: reorder,
    }
  })
}

/** `sps_max_num_reorder_pics` of the highest sub-layer. H.265 always states it. */
export function readH265ReorderPictures(sps: Buffer): number | null {
  return readH265Sps(sps)?.reorderPictures ?? null
}

/** `pic_order_cnt_lsb` of a slice, or `null` when this SPS does not put one there. */
export function readH264PocLsb(slice: Buffer, sps: H264SpsFacts): number | null {
  if (sps.pocType !== 0) return null
  return readOrNull(() => {
    const bits = new NalBits(slice.subarray(0, SLICE_HEADER_BYTES))
    const idr = (bits.u(8) & 0x1f) === 5
    bits.ue()
    bits.ue()
    bits.ue()
    if (sps.separateColourPlane) bits.u(2)
    bits.u(sps.frameNumBits)
    if (!sps.frameMbsOnly && bits.flag()) bits.u(1)
    if (idr) bits.ue()
    return bits.u(sps.pocLsbBits)
  })
}
