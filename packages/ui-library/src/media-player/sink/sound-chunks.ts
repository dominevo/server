/**
 * Frames of AAC -> stretches of sound. A decoder needs the frames before the ones that are wanted, and
 * browsers differ in what they leave out at the beginning: so some more go in first, and what comes out
 * is counted from its end.
 */
import { type AdtsFramer, adtsFramerOf } from '../fmp4'
import type { SoundBuffer, SoundContext } from './sound-context'
import { frameMsOf, type SoundFrame, type SoundSeries } from './sound-frames'

/** Enough for each browser: one leaves out two frames and a little, another takes no fewer than three. */
export const LEAD_FRAMES = 4

export interface SoundChunk {
  readonly startMs: number
  readonly durationS: number
  readonly buffer: SoundBuffer
  /** Where in the buffer it begins: what is before it is right as well, for a frame at least. */
  readonly offsetS: number
}

function joined(parts: readonly Uint8Array[]): ArrayBuffer {
  const whole = new Uint8Array(parts.reduce((bytes, { length }) => bytes + length, 0))
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return whole.buffer
}

const framers = new WeakMap<SoundSeries, AdtsFramer | null>()

/** `null`: such a sound is not decoded here. */
export function framerOf(series: SoundSeries): AdtsFramer | null {
  const known = framers.get(series)
  if (known !== undefined) return known
  const framer = adtsFramerOf(series.specificConfig)
  framers.set(series, framer)
  return framer
}

/**
 * @param lead the frames before them, as many as there are.
 * @returns `null`: they cannot be decoded.
 */
export async function decodeChunk(
  context: Pick<SoundContext, 'decodeAudioData'>,
  lead: readonly SoundFrame[],
  wanted: readonly SoundFrame[],
): Promise<SoundChunk | null> {
  const [first] = wanted
  const frame = first === undefined ? null : framerOf(first.series)
  if (first === undefined || frame === null) return null
  const missing = Math.max(0, LEAD_FRAMES - lead.length)
  const stand = Array.from({ length: missing }, () => lead[0] ?? first)
  const frames = [...stand, ...lead.slice(-LEAD_FRAMES), ...wanted]
  const framed = frames.flatMap(({ payload }) => frame(payload) ?? [])
  if (framed.length !== frames.length) return null
  try {
    const buffer = await context.decodeAudioData(joined(framed))
    const durationS = (frameMsOf(first) * wanted.length) / 1000
    const offsetS = buffer.duration - durationS
    return offsetS < 0 ? null : { startMs: first.timeMs, durationS, buffer, offsetS }
  } catch {
    // It says nothing but that it cannot.
    return null
  }
}
