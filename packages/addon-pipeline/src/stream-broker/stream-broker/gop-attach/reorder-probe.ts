import {
  type GopVideoCodec,
  type H264SpsFacts,
  nalTypeOf,
  type PictureHead,
  readH264PocLsb,
  readH264Sps,
  readH265ReorderPictures,
} from './picture-head.js'

/**
 * Does this stream send pictures in another order than it shows them (B-frames)?
 *
 * - `none`: decode order is display order, so a consumer may state "no reordering" to its decoder;
 * - `reordered`: it does reorder, and the stream cannot be played under that statement;
 * - `undecided`: not enough pictures seen yet.
 */
export type ReorderVerdict = 'none' | 'reordered' | 'undecided'

/** What the verdict rests on: the parameter set's own statement, or the pictures. */
export type ReorderBasis = 'parameter-set' | 'pictures'

const H264_BASELINE_PROFILE = 66
const H264_IDR = 5
/** H.265 leading pictures (RADL / RASL): shown before the keyframe they follow. */
const H265_LEADING_MIN = 6
const H265_LEADING_MAX = 9
/** One frame advances the H.264 picture order count by 2 (by 1 in some encoders). */
const POC_FRAME_STEP = 2
/** A picture sent early is followed, in decode order, by one shown before it. */
const PICTURES_THAT_DECIDE = 3

/**
 * Fed one picture at a time, in decode order, from a keyframe on.
 *
 * A parameter set that rules reordering out decides at once. One that merely ALLOWS it decides
 * nothing: many cameras state the level's maximum, or nothing, and never reorder. Then the
 * display positions decide. H.264: two pictures one frame apart are enough, by their picture
 * order count; three always are. H.265: three pictures, because its order count is not read here
 * and a timestamp does not say how far apart two neighbours should be.
 *
 * The display position is the picture order count when the slice carries it, because a camera
 * that steps its clock back must not read as a reordering one; else the timestamp.
 *
 * `reordered` is final. `none` read off the pictures is not: an encoder may start using
 * B-frames later, so the probe keeps looking.
 */
export class ReorderProbe {
  private sps: H264SpsFacts | null = null
  private statedNone = false
  private reordered = false
  private pictures = 0
  /** Display positions of the last two pictures, oldest first. */
  private previous: number | null = null
  private newest: number | null = null
  private oneFrameApart = false

  constructor(private readonly codec: GopVideoCodec) {}

  get verdict(): ReorderVerdict {
    if (this.reordered) return 'reordered'
    if (this.statedNone || this.oneFrameApart || this.pictures >= PICTURES_THAT_DECIDE) {
      return 'none'
    }
    return 'undecided'
  }

  get basis(): ReorderBasis {
    return this.statedNone ? 'parameter-set' : 'pictures'
  }

  /** @param ticks the picture's timestamp, unwrapped. */
  observe(head: PictureHead, ticks: number): void {
    if (head.sps !== null) this.readParameterSet(head.sps)
    if (this.statedNone || this.reordered) return
    this.pictures += 1

    const type = head.slice === null ? -1 : nalTypeOf(head.slice, this.codec)
    if (this.codec === 'h265' && type >= H265_LEADING_MIN && type <= H265_LEADING_MAX) {
      this.reordered = true
      return
    }

    const poc = this.pictureOrderCount(head)
    if (poc !== null && type === H264_IDR) {
      this.previous = null
      this.newest = poc
      return
    }
    const position = poc ?? ticks
    if (this.newest !== null) {
      // Between the last two: the newer of them was sent ahead of its turn. A position below
      // BOTH is a clock step or a restart of the count, which says nothing.
      if (this.previous !== null && position > this.previous && position < this.newest) {
        this.reordered = true
        return
      }
      const step = position - this.newest
      if (poc !== null && step >= 1 && step <= POC_FRAME_STEP) this.oneFrameApart = true
    }
    this.previous = this.newest
    this.newest = position
  }

  private readParameterSet(sps: Buffer): void {
    if (this.codec === 'h265') {
      this.statedNone = readH265ReorderPictures(sps) === 0
      return
    }
    this.sps = readH264Sps(sps)
    if (this.sps === null) return
    this.statedNone =
      this.sps.profileIdc === H264_BASELINE_PROFILE ||
      this.sps.pocType === 2 ||
      this.sps.reorderFrames === 0
  }

  /** The slice's picture order count, unwrapped against the newest one. */
  private pictureOrderCount(head: PictureHead): number | null {
    if (this.codec !== 'h264' || this.sps === null || head.slice === null) return null
    const lsb = readH264PocLsb(head.slice, this.sps)
    if (lsb === null || this.newest === null || nalTypeOf(head.slice, 'h264') === H264_IDR) {
      return lsb
    }
    const range = 2 ** this.sps.pocLsbBits
    const ahead = (((lsb - this.newest) % range) + range) % range
    return this.newest + (ahead > range / 2 ? ahead - range : ahead)
  }
}
