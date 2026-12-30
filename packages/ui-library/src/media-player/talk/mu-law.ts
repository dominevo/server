/** G.711 mu-law, as `voice` frames carry it. */
const BIAS = 0x84
const LOUDEST = 32_635

/** @param sample from -1 to 1. What is louder is cut there, what is no number is silence. */
export function toMuLaw(sample: number): number {
  const pcm = Math.round((Number.isNaN(sample) ? 0 : sample) * 32_767)
  const magnitude = Math.min(LOUDEST, Math.abs(pcm)) + BIAS
  // The highest bit of the magnitude is one of 7 to 14.
  const exponent = 24 - Math.clz32(magnitude)
  const mantissa = (magnitude >> (exponent + 3)) & 0x0f
  return ~((pcm < 0 ? 0x80 : 0) | (exponent << 4) | mantissa) & 0xff
}
