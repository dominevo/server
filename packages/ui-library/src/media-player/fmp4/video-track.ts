/** A video track as a media source takes it. Times are milliseconds. */
import type { VideoConfig } from '@dominevo/types/media-protocol'
import { box, u16, u32, zeros } from './boxes'
import { codecRecordOf } from './codec-record'
import { fragment, initSegment } from './track'

const TIMESCALE = 1000
const DPI_72 = 0x480000

export interface VideoSample {
  readonly atMs: number
  readonly durationMs: number
  readonly keyframe: boolean
  /** NAL units, each with a length of four bytes. */
  readonly payload: Uint8Array
}

/** `null` when the config lacks a parameter set. */
export function videoInitSegment(config: VideoConfig): Uint8Array<ArrayBuffer> | null {
  const codec = codecRecordOf(config)
  if (codec === null) return null
  const { width, height } = config
  const sampleEntry = box(
    codec.entry,
    zeros(6),
    u16(1),
    zeros(16),
    u16(width),
    u16(height),
    u32(DPI_72),
    u32(DPI_72),
    u32(0),
    u16(1),
    zeros(32),
    u16(24),
    u16(0xffff),
    codec.record,
  )
  const mediaHeader = box('vmhd', u32(1), zeros(8))
  return initSegment({
    kind: 'vide',
    timescale: TIMESCALE,
    mediaHeader,
    sampleEntry,
    width,
    height,
  })
}

const isSameBytes = (one: Uint8Array, other: Uint8Array | undefined): boolean =>
  one.length === other?.length && one.every((byte, at) => byte === other[at])

/** A decoder that was given one of them needs nothing to be given the other. */
export function isSameVideoConfig(one: VideoConfig, other: VideoConfig): boolean {
  return (
    one.codecString === other.codecString &&
    one.width === other.width &&
    one.height === other.height &&
    one.parameterSets.length === other.parameterSets.length &&
    one.parameterSets.every((set, at) => isSameBytes(set, other.parameterSets[at]))
  )
}

export const videoFragment = (
  sequence: number,
  { atMs, durationMs, keyframe, payload }: VideoSample,
): Uint8Array<ArrayBuffer> =>
  fragment(sequence, { at: atMs, duration: durationMs, keyframe, payload })
