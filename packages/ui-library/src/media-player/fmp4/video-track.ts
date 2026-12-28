/**
 * A video track as a media source takes it: one initialisation segment per config, then one fragment
 * per picture, so that a picture can be shown as soon as it is here. Times are milliseconds.
 */
import type { VideoConfig } from '@dominevo/types/media-protocol'
import { box, joinParts, u16, u32, u64, zeros } from './boxes'
import { codecRecordOf } from './codec-record'

const TIMESCALE = 1000
const TRACK = 1
const IDENTITY_MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32)
/** `und` in the packed form the format uses. */
const NO_LANGUAGE = 0x55c4
const DPI_72 = 0x480000

const NEEDS_NOTHING_BEFORE = 0x02000000
const NEEDS_OTHERS = 0x01010000
const BASE_IS_FRAGMENT = 0x020000
/** The run states the data offset, then per picture its duration, size and flags. */
const RUN_FIELDS = 0x000701

export interface VideoSample {
  readonly atMs: number
  readonly durationMs: number
  readonly keyframe: boolean
  /** NAL units, each with a length of four bytes. */
  readonly payload: Uint8Array
}

function sampleTable(entry: Uint8Array): Uint8Array {
  // All pictures are in fragments, so the tables of the movie itself are empty.
  const empty = (type: string, bytes: number): Uint8Array => box(type, zeros(bytes))
  return box(
    'stbl',
    box('stsd', u32(0), u32(1), entry),
    empty('stts', 8),
    empty('stsc', 8),
    empty('stsz', 12),
    empty('stco', 8),
  )
}

/** `null` when the config lacks a parameter set. */
export function videoInitSegment(config: VideoConfig): Uint8Array<ArrayBuffer> | null {
  const codec = codecRecordOf(config)
  if (codec === null) return null
  const { width, height } = config
  const entry = box(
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
  const source = box('dinf', box('dref', u32(0), u32(1), box('url ', u32(1))))
  const media = box(
    'mdia',
    box('mdhd', u32(0), u32(0), u32(0), u32(TIMESCALE), u32(0), u16(NO_LANGUAGE), u16(0)),
    box('hdlr', u32(0), u32(0), 'vide', zeros(12), 'video', [0]),
    box('minf', box('vmhd', u32(1), zeros(8)), source, sampleTable(entry)),
  )
  const track = box(
    'trak',
    box(
      'tkhd',
      u32(3),
      u32(0),
      u32(0),
      u32(TRACK),
      u32(0),
      u32(0),
      zeros(16),
      IDENTITY_MATRIX,
      u32(width << 16),
      u32(height << 16),
    ),
    media,
  )
  const movie = box(
    'mvhd',
    u32(0),
    u32(0),
    u32(0),
    u32(TIMESCALE),
    u32(0),
    u32(0x10000),
    u16(0x100),
    zeros(10),
    IDENTITY_MATRIX,
    zeros(24),
    u32(TRACK + 1),
  )
  const defaults = box('trex', u32(0), u32(TRACK), u32(1), u32(0), u32(0), u32(0))
  return joinParts([
    box('ftyp', 'iso5', u32(0), 'iso5iso6mp41'),
    box('moov', movie, track, box('mvex', defaults)),
  ])
}

export function videoFragment(sequence: number, sample: VideoSample): Uint8Array<ArrayBuffer> {
  const { atMs, durationMs, keyframe, payload } = sample
  const head = (dataOffset: number): Uint8Array =>
    box(
      'moof',
      box('mfhd', u32(0), u32(sequence)),
      box(
        'traf',
        box('tfhd', u32(BASE_IS_FRAGMENT), u32(TRACK)),
        box('tfdt', u32(0x01000000), u64(atMs)),
        box(
          'trun',
          u32(RUN_FIELDS),
          u32(1),
          u32(dataOffset),
          u32(durationMs),
          u32(payload.length),
          u32(keyframe ? NEEDS_NOTHING_BEFORE : NEEDS_OTHERS),
        ),
      ),
    )
  const headBytes = head(0).length
  return joinParts([head(headBytes + 8), box('mdat', payload)])
}
