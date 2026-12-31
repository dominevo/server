/** An AAC track as a media source takes it. Times are samples. */
import type { AudioConfig } from '@dominevo/types/media-protocol'
import { box, joinParts, u16, u32, zeros } from './boxes'
import { fragment, initSegment } from './track'

/** Samples a second by their index in the decoder config (ISO/IEC 14496-3). */
const SAMPLE_RATES = [
  96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000,
  7_350,
] as const
/** The rate is written out. */
const RATE_IS_EXPLICIT = 15
const TYPE_IS_LONGER = 31
/** The upper half of the sound is made up by the decoder, over a core of half the rate. */
const WITH_EXTENSION: ReadonlySet<number> = new Set([5, 29])
const FRAME_SAMPLES = 1024
const SHORT_FRAME_SAMPLES = 960

export interface AacFraming {
  /** Of the core: what a frame is counted in. */
  readonly sampleRate: number
  readonly samplesPerFrame: number
  /** Of the core, too. */
  readonly objectType: number
  readonly channelConfiguration: number
}

/** How long a frame is, from the config itself. `null`: this is no config a frame can be counted by. */
export function aacFramingOf(specificConfig: Uint8Array): AacFraming | null {
  const bits = Array.from(specificConfig, (byte) => byte.toString(2).padStart(8, '0')).join('')
  let at = 0
  const take = (count: number): number => {
    at += count
    return Number.parseInt(bits.slice(at - count, at), 2)
  }
  const takeType = (): number => {
    const type = take(5)
    return type === TYPE_IS_LONGER ? 32 + take(6) : type
  }
  const takeRate = (): number | undefined => {
    const index = take(4)
    return index === RATE_IS_EXPLICIT ? take(24) : SAMPLE_RATES[index]
  }
  const type = takeType()
  const sampleRate = takeRate()
  const channelConfiguration = take(4)
  let objectType = type
  if (WITH_EXTENSION.has(type)) {
    takeRate()
    objectType = takeType()
  }
  const isShort = take(1) === 1
  if (sampleRate === undefined || !(sampleRate > 0) || at > bits.length) return null
  const samplesPerFrame = isShort ? SHORT_FRAME_SAMPLES : FRAME_SAMPLES
  return { sampleRate, samplesPerFrame, objectType, channelConfiguration }
}

/** Length in the form of four bytes, as every reader takes it. */
const descriptor = (tag: number, ...parts: readonly (Uint8Array | readonly number[])[]) => {
  const body = joinParts(parts)
  const sevenBits = [21, 14, 7, 0].map(
    (shift, index) => ((body.length >> shift) & 0x7f) | (index < 3 ? 0x80 : 0),
  )
  return joinParts([[tag], sevenBits, body])
}

const AAC_OBJECT = 0x40
/** An audio stream, with the reserved bit set. */
const AUDIO_STREAM = 0x15

function decoderDescription(specificConfig: Uint8Array): Uint8Array {
  const decoder = descriptor(
    4,
    [AAC_OBJECT, AUDIO_STREAM, 0, 0, 0],
    u32(0),
    u32(0),
    descriptor(5, specificConfig),
  )
  return box('esds', u32(0), descriptor(3, u16(0), [0], decoder, descriptor(6, [2])))
}

/** `null` when the frames of this config cannot be counted. */
export function audioInitSegment(config: AudioConfig): Uint8Array<ArrayBuffer> | null {
  const framing = aacFramingOf(config.specificConfig)
  if (framing === null) return null
  const { sampleRate } = framing
  const sampleEntry = box(
    'mp4a',
    zeros(6),
    u16(1),
    zeros(8),
    u16(config.channels),
    u16(16),
    u32(0),
    // Whole samples in the upper half; what does not fit is only in the decoder config.
    u16(sampleRate > 0xffff ? 0 : sampleRate),
    u16(0),
    decoderDescription(config.specificConfig),
  )
  const mediaHeader = box('smhd', u32(0), u32(0))
  return initSegment({ kind: 'soun', timescale: sampleRate, mediaHeader, sampleEntry })
}

export interface AudioSample {
  readonly atSamples: number
  readonly samples: number
  /** One AAC frame, without a transport header. */
  readonly payload: Uint8Array
}

export const audioFragment = (
  sequence: number,
  { atSamples, samples, payload }: AudioSample,
): Uint8Array<ArrayBuffer> =>
  fragment(sequence, { at: atSamples, duration: samples, keyframe: true, payload })

/** What a media source is asked about. */
export const audioMimeOf = (codecString: string): string => `audio/mp4; codecs="${codecString}"`
