/**
 * What the tracks of a media source have in common: one initialisation segment per config, then
 * fragments of one sample each, so that a sample can be used as soon as it is here.
 */
import { box, joinParts, u16, u32, u64, zeros } from './boxes'

const TRACK = 1
const IDENTITY_MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32)
/** `und` in the packed form the format uses. */
const NO_LANGUAGE = 0x55c4
const FULL_VOLUME = 0x0100
const MOVIE_TIMESCALE = 1000

const NEEDS_NOTHING_BEFORE = 0x02000000
const NEEDS_OTHERS = 0x01010000
const BASE_IS_FRAGMENT = 0x020000
/** The run states the data offset, then per sample its duration, size and flags. */
const RUN_FIELDS = 0x000701

export interface TrackDescription {
  readonly kind: 'vide' | 'soun'
  /** Units a second, for the times of this track. */
  readonly timescale: number
  /** `vmhd` or `smhd`. */
  readonly mediaHeader: Uint8Array
  readonly sampleEntry: Uint8Array
  /** Of a picture. */
  readonly width?: number
  readonly height?: number
}

/** Times are in units of the timescale of the track. */
export interface TrackSample {
  readonly at: number
  readonly duration: number
  readonly keyframe: boolean
  readonly payload: Uint8Array
}

function sampleTable(entry: Uint8Array): Uint8Array {
  // All samples are in fragments, so the tables of the movie itself are empty.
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

export function initSegment(description: TrackDescription): Uint8Array<ArrayBuffer> {
  const { kind, timescale, mediaHeader, sampleEntry, width = 0, height = 0 } = description
  const handler = kind === 'vide' ? 'video' : 'sound'
  const source = box('dinf', box('dref', u32(0), u32(1), box('url ', u32(1))))
  const media = box(
    'mdia',
    box('mdhd', u32(0), u32(0), u32(0), u32(timescale), u32(0), u16(NO_LANGUAGE), u16(0)),
    box('hdlr', u32(0), u32(0), kind, zeros(12), handler, [0]),
    box('minf', mediaHeader, source, sampleTable(sampleEntry)),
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
      zeros(12),
      u16(kind === 'soun' ? FULL_VOLUME : 0),
      u16(0),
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
    u32(MOVIE_TIMESCALE),
    u32(0),
    u32(0x10000),
    u16(FULL_VOLUME),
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

export function fragment(sequence: number, sample: TrackSample): Uint8Array<ArrayBuffer> {
  const { at, duration, keyframe, payload } = sample
  const head = (dataOffset: number): Uint8Array =>
    box(
      'moof',
      box('mfhd', u32(0), u32(sequence)),
      box(
        'traf',
        box('tfhd', u32(BASE_IS_FRAGMENT), u32(TRACK)),
        box('tfdt', u32(0x01000000), u64(at)),
        box(
          'trun',
          u32(RUN_FIELDS),
          u32(1),
          u32(dataOffset),
          u32(duration),
          u32(payload.length),
          u32(keyframe ? NEEDS_NOTHING_BEFORE : NEEDS_OTHERS),
        ),
      ),
    )
  const headBytes = head(0).length
  return joinParts([head(headBytes + 8), box('mdat', payload)])
}
