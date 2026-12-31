/** One AAC frame of nothing (ISO/IEC 14496-3, `raw_data_block`): what a hole in the sound is filled with. */
import type { AacFraming } from './audio-track'

/** The kinds whose frames are these elements: main and low complexity, also under an extension. */
const PLAIN: ReadonlySet<number> = new Set([1, 2, 5, 29])

/** Gain, one long window, no band, and none of the three tools. */
const EMPTY_CHANNEL = `00000000${'0'.repeat(11)}000`
/** Element id, tag, and its channels; a pair says that they share no window. */
const ELEMENTS: Readonly<Record<number, string>> = {
  1: `0000000${EMPTY_CHANNEL}`,
  2: `00100000${EMPTY_CHANNEL}${EMPTY_CHANNEL}`,
}
const END = '111'

/** `null`: there is no word for it here. */
export function silentFrameOf({
  objectType,
  channelConfiguration,
}: AacFraming): Uint8Array<ArrayBuffer> | null {
  const element = ELEMENTS[channelConfiguration]
  if (element === undefined || !PLAIN.has(objectType)) return null
  const bits = `${element}${END}`
  return Uint8Array.from({ length: Math.ceil(bits.length / 8) }, (_, at) =>
    Number.parseInt(bits.slice(at * 8, at * 8 + 8).padEnd(8, '0'), 2),
  )
}
