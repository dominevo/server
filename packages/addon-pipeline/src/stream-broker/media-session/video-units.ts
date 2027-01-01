import {
  encodeVideoConfig,
  joinNalUnits,
  type VideoConfig,
  withoutReordering,
  withoutReorderingInSets,
} from '@dominevo/types'
import {
  type GopVideoCodec,
  nalTypeOf,
  readH264Sps,
  readH265Sps,
} from '../stream-broker/gop-attach/picture-head.js'
import { codecStringOf } from './codec-string.js'

/** A picture as it goes on the wire, before it has a number and a time. */
export interface VideoUnit {
  /** NAL units, each with its length. */
  readonly payload: Uint8Array
  readonly keyframe: boolean
  /** The config it is decoded with: the same object until the config changes. */
  readonly config: Uint8Array
}

/** Why a picture cannot be served. The first two are of the stream, the others of the picture. */
export type VideoUnitRefusal =
  | 'no-parameter-sets'
  | 'unreadable-parameter-set'
  | 'empty'
  | 'too-big'

export type VideoUnitResult =
  | { readonly ok: true; readonly unit: VideoUnit }
  | { readonly ok: false; readonly reason: VideoUnitRefusal }

const START_CODE = Buffer.from([0, 0, 1])
const H264_SPS = 7
const H264_PPS = 8
const H265_VPS = 32
const H265_SPS = 33
const H265_PPS = 34

function isParameterSet(type: number, codec: GopVideoCodec): boolean {
  return codec === 'h264'
    ? type === H264_SPS || type === H264_PPS
    : type >= H265_VPS && type <= H265_PPS
}

const isSequenceSet = (type: number, codec: GopVideoCodec): boolean =>
  type === (codec === 'h264' ? H264_SPS : H265_SPS)

/** The NAL units of an Annex-B picture, as views. A NAL never ends in a zero byte. */
export function nalsOfPicture(annexB: Buffer): readonly Buffer[] {
  const nals: Buffer[] = []
  let found = annexB.indexOf(START_CODE)
  while (found >= 0) {
    const from = found + START_CODE.length
    found = annexB.indexOf(START_CODE, from)
    let to = found < 0 ? annexB.length : found
    while (to > from && annexB[to - 1] === 0) to -= 1
    if (to > from) nals.push(annexB.subarray(from, to))
  }
  return nals
}

const sameSets = (a: readonly Buffer[], b: readonly Buffer[]): boolean =>
  a.length === b.length && a.every((set, index) => b[index]?.equals(set) === true)

/**
 * Turns the pictures of ONE run into what a page decodes: parameter sets go into the config, the
 * rest into the unit.
 *
 * The config states "no reordering" (`withoutReordering`), so a set the camera repeats in a picture
 * must not say otherwise after it: it is taken out. A set that CHANGES at a keyframe makes a new
 * config. One that changes between two keyframes stays in its picture, rewritten the same way,
 * because a new config needs a keyframe.
 */
/** What the pictures of a stream are, for its line in the log and for who asks about it. */
export interface PictureShape {
  readonly codec: string
  readonly width: number
  readonly height: number
}

export class VideoUnits {
  private shape: PictureShape | null = null
  /** As the camera sent them, for the comparison. */
  private sets: readonly Buffer[] = []
  private config: Uint8Array | null = null

  /** @param onNotRewritten a sequence set that could not be made to say "no reordering". */
  constructor(
    private readonly codec: GopVideoCodec,
    private readonly onNotRewritten: (reason: string) => void,
  ) {}

  /**
   * The sets of a keyframe that is not sent. The one the run begins with may come without any: a camera
   * that has them in its SDP alone gets them on the first picture of an attach, and on no other.
   */
  learn(annexB: Buffer): void {
    const sets = this.setsIn(nalsOfPicture(annexB))
    if (sets.length === 0) return
    const complete = this.completed(sets)
    this.config = this.configOf(complete)
    if (this.config !== null) this.sets = complete
  }

  take(annexB: Buffer, keyframe: boolean): VideoUnitResult {
    const nals = nalsOfPicture(annexB)
    const sets = this.setsIn(nals)
    const picture = nals.filter((nal) => !isParameterSet(nalTypeOf(nal, this.codec), this.codec))
    if (picture.length === 0) return { ok: false, reason: 'empty' }

    const changed = sets.filter((set) => !this.sets.some((known) => known.equals(set)))
    if (keyframe && sets.length > 0) {
      const complete = this.completed(sets)
      if (this.config === null || !sameSets(complete, this.sets)) {
        this.config = this.configOf(complete)
        if (this.config === null) return { ok: false, reason: 'unreadable-parameter-set' }
        this.sets = complete
      }
      return this.unitOf(picture, this.config, keyframe)
    }
    if (this.config === null) return { ok: false, reason: 'no-parameter-sets' }
    return this.unitOf(
      [...changed.map((set) => this.inPlace(set)), ...picture],
      this.config,
      keyframe,
    )
  }

  private setsIn(nals: readonly Buffer[]): readonly Buffer[] {
    return nals.filter((nal) => isParameterSet(nalTypeOf(nal, this.codec), this.codec))
  }

  /** A keyframe may repeat only some of its sets: the kinds it leaves out are still the old ones. */
  private completed(sets: readonly Buffer[]): readonly Buffer[] {
    const sent = new Set(sets.map((set) => nalTypeOf(set, this.codec)))
    const kept = this.sets.filter((set) => !sent.has(nalTypeOf(set, this.codec)))
    const once = [...kept, ...sets].filter(
      (set, index, all) => all.findIndex((other) => other.equals(set)) === index,
    )
    return once.toSorted((a, b) => nalTypeOf(a, this.codec) - nalTypeOf(b, this.codec))
  }

  private unitOf(
    nals: readonly Uint8Array[],
    config: Uint8Array,
    keyframe: boolean,
  ): VideoUnitResult {
    try {
      return { ok: true, unit: { payload: joinNalUnits(nals), config, keyframe } }
    } catch (err) {
      // The encoder refuses what is over the protocol's sizes, and those come from the camera.
      if (err instanceof RangeError) return { ok: false, reason: 'too-big' }
      throw err
    }
  }

  private inPlace(set: Buffer): Uint8Array {
    if (!isSequenceSet(nalTypeOf(set, this.codec), this.codec)) return set
    const rewritten = withoutReordering(this.codec, set)
    if (rewritten.ok) return rewritten.value.nal
    this.onNotRewritten(rewritten.reason)
    return set
  }

  /** Of the config made last. `null`: none was made yet. */
  get picture(): PictureShape | null {
    return this.shape
  }

  private configOf(sets: readonly Buffer[]): Uint8Array | null {
    const sequence = sets.find((set) => isSequenceSet(nalTypeOf(set, this.codec), this.codec))
    if (sequence === undefined) return null
    const size = this.codec === 'h264' ? readH264Sps(sequence) : readH265Sps(sequence)
    const codecString = codecStringOf(this.codec, sequence)
    if (size === null || codecString === null) return null
    const rewritten = withoutReorderingInSets(this.codec, sets)
    if (!rewritten.ok) this.onNotRewritten(rewritten.reason)
    const config: VideoConfig = {
      codec: this.codec,
      width: size.width,
      height: size.height,
      codecString,
      parameterSets: rewritten.ok ? rewritten.value.parameterSets : sets,
    }
    this.shape = { codec: codecString, width: size.width, height: size.height }
    try {
      return encodeVideoConfig(config)
    } catch (err) {
      if (err instanceof RangeError) return null
      throw err
    }
  }
}
