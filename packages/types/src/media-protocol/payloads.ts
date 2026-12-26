/**
 * What the payload holds, for the kinds that have a layout. Big-endian. Bytes after the last field are
 * a later addition: a reader ignores them.
 *
 * Video config: u8 codec (1 H.264, 2 H.265), u8 0, u16 width, u16 height, u8 length of the codec
 * string, u8 number of parameter sets, the codec string (ASCII), then per set u16 length and the NAL.
 * Audio config: u8 codec (1 AAC), u8 channels, u8 length of the codec string, u8 length of the
 * decoder config, u32 sample rate, the codec string (ASCII), the decoder config.
 * Video unit: one picture, per NAL u32 length and the NAL.
 * Audio frame: one AAC frame without a transport header. Still: a JPEG. Voice: mu-law samples.
 */
import { MEDIA_MAX_NALS, MEDIA_UNIT_MAX_BYTES } from './limits.js'
import { type MediaResult, refused, requireInteger, taken, viewOf } from './result.js'

export type MediaVideoCodec = 'h264' | 'h265'

export interface VideoConfig {
  readonly codec: MediaVideoCodec
  readonly width: number
  readonly height: number
  /** The exact string a decoder is asked about, e.g. `avc1.4d001e`. */
  readonly codecString: string
  readonly parameterSets: readonly Uint8Array[]
}
export interface AudioConfig {
  readonly codec: 'aac'
  readonly channels: number
  readonly sampleRate: number
  readonly codecString: string
  /** AudioSpecificConfig. */
  readonly specificConfig: Uint8Array
}

const VIDEO_FIXED_BYTES = 8
const AUDIO_FIXED_BYTES = 8
const AAC = 1
const MAX_PARAMETER_SETS = 32
const MAX_CHANNELS = 8
const MAX_SAMPLE_RATE = 192_000
export const MAX_CODEC_STRING = 64
/** Printable ASCII without a space. */
export const CODEC_STRING = /^[\x21-\x7e]+$/

function asciiBytes(text: string): readonly number[] {
  requireInteger('length of the codec string', text.length, 1, MAX_CODEC_STRING)
  if (!CODEC_STRING.test(text)) throw new RangeError('media protocol: codec string is not ASCII')
  return Array.from(text, (character) => character.charCodeAt(0))
}

function codecStringAt(bytes: Uint8Array, at: number, length: number): string | null {
  if (length === 0 || length > MAX_CODEC_STRING) return null
  const text = String.fromCharCode(...bytes.subarray(at, at + length))
  return CODEC_STRING.test(text) ? text : null
}

export function encodeVideoConfig(config: VideoConfig): Uint8Array {
  const text = asciiBytes(config.codecString)
  const { parameterSets } = config
  requireInteger('number of parameter sets', parameterSets.length, 1, MAX_PARAMETER_SETS)
  const size = parameterSets.reduce(
    (sum, set) => sum + 2 + requireInteger('parameter set', set.byteLength, 1, 0xffff),
    VIDEO_FIXED_BYTES + text.length,
  )
  const bytes = new Uint8Array(size)
  const view = viewOf(bytes)
  view.setUint8(0, config.codec === 'h264' ? 1 : 2)
  view.setUint16(2, requireInteger('width', config.width, 1, 0xffff))
  view.setUint16(4, requireInteger('height', config.height, 1, 0xffff))
  view.setUint8(6, text.length)
  view.setUint8(7, parameterSets.length)
  bytes.set(text, VIDEO_FIXED_BYTES)
  parameterSets.reduce((at, set) => {
    view.setUint16(at, set.byteLength)
    bytes.set(set, at + 2)
    return at + 2 + set.byteLength
  }, VIDEO_FIXED_BYTES + text.length)
  return bytes
}

export function decodeVideoConfig(bytes: Uint8Array): MediaResult<VideoConfig> {
  if (bytes.byteLength < VIDEO_FIXED_BYTES) return refused('truncated')
  const view = viewOf(bytes)
  const code = view.getUint8(0)
  if (code !== 1 && code !== 2) return refused('unknown-codec')
  const width = view.getUint16(2)
  const height = view.getUint16(4)
  const textLength = view.getUint8(6)
  const count = view.getUint8(7)
  if (width === 0 || height === 0) return refused('malformed')
  if (count === 0 || count > MAX_PARAMETER_SETS) return refused('malformed')
  if (bytes.byteLength < VIDEO_FIXED_BYTES + textLength) return refused('truncated')
  const codecString = codecStringAt(bytes, VIDEO_FIXED_BYTES, textLength)
  if (codecString === null) return refused('malformed')

  const parameterSets: Uint8Array[] = []
  let at = VIDEO_FIXED_BYTES + textLength
  for (let index = 0; index < count; index += 1) {
    if (at + 2 > bytes.byteLength) return refused('truncated')
    const length = view.getUint16(at)
    if (length === 0) return refused('malformed')
    if (at + 2 + length > bytes.byteLength) return refused('truncated')
    parameterSets.push(bytes.subarray(at + 2, at + 2 + length))
    at += 2 + length
  }
  return taken({ codec: code === 1 ? 'h264' : 'h265', width, height, codecString, parameterSets })
}

export function encodeAudioConfig(config: AudioConfig): Uint8Array {
  const text = asciiBytes(config.codecString)
  const { specificConfig } = config
  requireInteger('decoder config', specificConfig.byteLength, 1, 0xff)
  const bytes = new Uint8Array(AUDIO_FIXED_BYTES + text.length + specificConfig.byteLength)
  const view = viewOf(bytes)
  view.setUint8(0, AAC)
  view.setUint8(1, requireInteger('channels', config.channels, 1, MAX_CHANNELS))
  view.setUint8(2, text.length)
  view.setUint8(3, specificConfig.byteLength)
  view.setUint32(4, requireInteger('sample rate', config.sampleRate, 1, MAX_SAMPLE_RATE))
  bytes.set(text, AUDIO_FIXED_BYTES)
  bytes.set(specificConfig, AUDIO_FIXED_BYTES + text.length)
  return bytes
}

export function decodeAudioConfig(bytes: Uint8Array): MediaResult<AudioConfig> {
  if (bytes.byteLength < AUDIO_FIXED_BYTES) return refused('truncated')
  const view = viewOf(bytes)
  if (view.getUint8(0) !== AAC) return refused('unknown-codec')
  const channels = view.getUint8(1)
  const textLength = view.getUint8(2)
  const configLength = view.getUint8(3)
  const sampleRate = view.getUint32(4)
  if (channels === 0 || channels > MAX_CHANNELS || configLength === 0) return refused('malformed')
  if (sampleRate === 0 || sampleRate > MAX_SAMPLE_RATE) return refused('malformed')
  const configAt = AUDIO_FIXED_BYTES + textLength
  if (bytes.byteLength < configAt + configLength) return refused('truncated')
  const codecString = codecStringAt(bytes, AUDIO_FIXED_BYTES, textLength)
  if (codecString === null) return refused('malformed')
  return taken({
    codec: 'aac',
    channels,
    sampleRate,
    codecString,
    specificConfig: bytes.subarray(configAt, configAt + configLength),
  })
}

/** NAL units without start codes -> the payload of a video unit. */
export function joinNalUnits(nals: readonly Uint8Array[]): Uint8Array {
  requireInteger('number of NALs', nals.length, 1, MEDIA_MAX_NALS)
  const size = nals.reduce(
    (sum, nal) => sum + 4 + requireInteger('NAL', nal.byteLength, 1, MEDIA_UNIT_MAX_BYTES),
    0,
  )
  const bytes = new Uint8Array(requireInteger('video unit', size, 1, MEDIA_UNIT_MAX_BYTES))
  const view = viewOf(bytes)
  nals.reduce((at, nal) => {
    view.setUint32(at, nal.byteLength)
    bytes.set(nal, at + 4)
    return at + 4 + nal.byteLength
  }, 0)
  return bytes
}

/** The NAL units of a video unit, as views. */
export function splitNalUnits(unit: Uint8Array): MediaResult<readonly Uint8Array[]> {
  if (unit.byteLength === 0) return refused('empty')
  if (unit.byteLength > MEDIA_UNIT_MAX_BYTES) return refused('too-large')
  const view = viewOf(unit)
  const nals: Uint8Array[] = []
  let at = 0
  while (at < unit.byteLength) {
    if (at + 4 > unit.byteLength) return refused('truncated')
    const length = view.getUint32(at)
    if (length === 0) return refused('malformed')
    if (nals.length === MEDIA_MAX_NALS) return refused('too-many-nals')
    if (at + 4 + length > unit.byteLength) return refused('truncated')
    nals.push(unit.subarray(at + 4, at + 4 + length))
    at += 4 + length
  }
  return taken(nals)
}
