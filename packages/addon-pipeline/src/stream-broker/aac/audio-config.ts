import type { AudioConfig } from '@dominevo/types'
import { AAC_SAMPLE_RATES, parseAudioSpecificConfig } from '../rtsp/audio/aac-config.js'

/** Samples of one channel in one AAC frame. */
export const AAC_FRAME_SAMPLES = 1024
const AAC_LC = 2
/** Channel configuration 7 is eight channels; 0 leaves them to the frames, which are not read here. */
const CHANNELS_OF: readonly (number | undefined)[] = [undefined, 1, 2, 3, 4, 5, 6, 8]

interface AacShape {
  readonly sampleRate: number
  readonly channels: number
}

export const frameMs = ({ sampleRate }: Pick<AacShape, 'sampleRate'>): number =>
  (AAC_FRAME_SAMPLES / sampleRate) * 1000

function configOf(shape: AacShape, objectType: number, specificConfig: Uint8Array): AudioConfig {
  return {
    codec: 'aac',
    sampleRate: shape.sampleRate,
    channels: shape.channels,
    codecString: `mp4a.40.${objectType}`,
    specificConfig,
  }
}

/** What describes AAC-LC of this shape. `null` for a shape the short form cannot say. */
export function aacLcConfig(shape: AacShape): AudioConfig | null {
  const rateIndex = AAC_SAMPLE_RATES.indexOf(shape.sampleRate)
  const channelConfig = CHANNELS_OF.indexOf(shape.channels)
  if (rateIndex < 0 || channelConfig < 1) return null
  const bits = (AAC_LC << 11) | (rateIndex << 7) | (channelConfig << 3)
  return configOf(shape, AAC_LC, Uint8Array.from([bits >> 8, bits & 0xff]))
}

/** The same, from the bytes a camera declared: they travel to the page as they are. */
export function declaredAacConfig(specificConfig: Uint8Array): AudioConfig | null {
  try {
    const { objectType, sampleRate, channelConfig } = parseAudioSpecificConfig(specificConfig)
    const channels = CHANNELS_OF[channelConfig]
    if (channels === undefined || sampleRate <= 0) return null
    return configOf({ sampleRate, channels }, objectType, Uint8Array.from(specificConfig))
  } catch {
    return null
  }
}
