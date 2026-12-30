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

const SBR = 5
/** What announces an extension behind the config of LC (ISO/IEC 14496-3, 1.6.2.1). */
const EXTENSION_SYNC = 0x2b7

/**
 * AAC-LC and nothing more: not HE-AAC (object type 5), not HE-AAC v2 (29), and no LC config that
 * announces SBR behind itself. SBR that only the frames say cannot be seen here.
 */
export function isPlainAacLc({ specificConfig }: Pick<AudioConfig, 'specificConfig'>): boolean {
  let at = 0
  const read = (bits: number): number => {
    let value = 0
    for (let n = 0; n < bits; n += 1, at += 1) {
      value = (value << 1) | (((specificConfig[at >> 3] ?? 0) >> (7 - (at & 7))) & 1)
    }
    return value
  }
  if (read(5) !== AAC_LC) return false
  if (read(4) === 0xf) read(24)
  read(4)
  // Frame length, core coder (with its delay) and extension flags of the general config.
  read(1)
  if (read(1) === 1) read(14)
  read(1)
  return !(read(11) === EXTENSION_SYNC && read(5) === SBR && read(1) === 1)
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
