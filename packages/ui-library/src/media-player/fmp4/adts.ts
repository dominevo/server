/** AAC frames that say by themselves how they are decoded: what `decodeAudioData` takes without a file. */

const HEADER_BYTES = 7
const LOW_COMPLEXITY = 2
/** The last rate that has a number. */
const LAST_RATE = 12
const FRAME_MAX_BYTES = 0x1fff

export type AdtsFramer = (payload: Uint8Array) => Uint8Array<ArrayBuffer> | null

/**
 * @returns what puts a header before a frame; that gives `null` for a frame that is too long. `null`: the
 * header has no word for this config. That is all but low complexity in frames of 1024 samples, at a rate and
 * with channels that have a number.
 */
export function adtsFramerOf(specificConfig: Uint8Array): AdtsFramer | null {
  const [first, second] = specificConfig
  if (first === undefined || second === undefined) return null
  const rate = ((first & 7) << 1) | (second >> 7)
  const channels = (second >> 3) & 15
  const isShort = (second & 4) !== 0
  const hasNumbers = rate <= LAST_RATE && channels >= 1 && channels <= 7
  if (first >> 3 !== LOW_COMPLEXITY || !hasNumbers || isShort) return null
  return (payload) => {
    const length = HEADER_BYTES + payload.length
    if (length > FRAME_MAX_BYTES) return null
    const frame = new Uint8Array(length)
    // Sync word, no checksum; a buffer whose fullness is not said; one frame.
    frame.set([
      0xff,
      0xf1,
      ((LOW_COMPLEXITY - 1) << 6) | (rate << 2) | (channels >> 2),
      ((channels & 3) << 6) | (length >> 11),
      (length >> 3) & 0xff,
      ((length & 7) << 5) | 0x1f,
      0xfc,
    ])
    frame.set(payload, HEADER_BYTES)
    return frame
  }
}
