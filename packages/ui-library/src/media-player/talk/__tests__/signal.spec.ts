/**
 * What the microphone hears and what the camera is sent are the same tone.
 *
 * Disarm (each was run): no filter in `ToVoiceRate` -> "does not come back"; `past` not kept -> "the size of
 * its blocks"; a wrong exponent in `toMuLaw` -> "decodes to what it was".
 */
import { describe, expect, it } from 'vitest'
import { toMuLaw } from '../mu-law'
import { ToVoiceRate, VOICE_RATE } from '../to-voice-rate'
import { FRAME_MS, VoiceFrames } from '../voice-frames'

/** Written from the segment table of G.711, not from the encoder. */
function fromMuLaw(code: number): number {
  const segments = [0, 132, 396, 924, 1_980, 4_092, 8_316, 16_764]
  const bits = 255 - code
  const isNegative = bits >= 128
  const segment = Math.floor((bits % 128) / 16)
  const size = (segments[segment] ?? 0) + (bits % 16) * 2 ** (segment + 3)
  return ((isNegative ? -1 : 1) * size) / 32_768
}

const tone = (hz: number, rate: number, seconds: number, level = 0.5): Float32Array =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, n) => {
    return level * Math.sin((2 * Math.PI * hz * n) / rate)
  })

/** How loud one frequency is in a signal: its amplitude. */
function levelAt(hz: number, signal: readonly number[]): number {
  let [re, im] = [0, 0]
  signal.forEach((sample, n) => {
    const angle = (2 * Math.PI * hz * n) / VOICE_RATE
    re += sample * Math.cos(angle)
    im += sample * Math.sin(angle)
  })
  return (2 * Math.hypot(re, im)) / signal.length
}

/** Through the frames, as a camera hears it, in the blocks of a microphone. */
function heard(samples: Float32Array, rate: number, block = Math.round(rate / 100)): number[] {
  const frames = new VoiceFrames()
  const payloads: Uint8Array[] = []
  for (let at = 0; at < samples.length; at += block) {
    for (const { payload } of frames.take(samples.subarray(at, at + block), rate)) {
      payloads.push(payload)
    }
  }
  // Without the first frame, in which the filter begins.
  return payloads.slice(1).flatMap((payload) => [...payload].map(fromMuLaw))
}

const db = (ratio: number): number => 20 * Math.log10(ratio)

describe('mu-law', () => {
  it('decodes to what it was, within the steps of the code', () => {
    for (let pcm = -32_600; pcm <= 32_600; pcm += 7) {
      const back = fromMuLaw(toMuLaw(pcm / 32_767)) * 32_768
      // Half a step of the segment.
      expect(Math.abs(back - pcm)).toBeLessThanOrEqual(8 + Math.abs(pcm) / 32)
    }
  })

  it('has one code for silence and does not turn over when it is too loud', () => {
    expect(toMuLaw(0)).toBe(0xff)
    expect(toMuLaw(Number.NaN)).toBe(0xff)
    expect([toMuLaw(1), toMuLaw(3), toMuLaw(-1), toMuLaw(-3)]).toEqual([0x80, 0x80, 0, 0])
  })
})

describe.each([48_000, 44_100, 16_000, 24_000, 8_000])('a microphone at %i Hz', (rate) => {
  it.each([300, 1_000, 3_000])('a tone of %i Hz keeps its height and its level', (hz) => {
    const signal = heard(tone(hz, rate, 1.04), rate)
    expect(signal).toHaveLength(8_000)
    expect(Math.abs(db(levelAt(hz, signal) / 0.5))).toBeLessThan(0.2)
    const other = Array.from({ length: 78 }, (_, n) => 50 * (n + 1)).filter((at) => at !== hz)
    for (const at of other) expect(db(levelAt(at, signal) / 0.5)).toBeLessThan(-35)
  })

  it('makes 25 frames of 40 ms out of each second', () => {
    const frames = new VoiceFrames().take(tone(400, rate, 1), rate)
    expect(frames).toHaveLength(25)
    expect(frames.every(({ payload }) => payload.byteLength === 320)).toBe(true)
    expect(frames.map(({ beforeMs }) => beforeMs).slice(-2)).toEqual([FRAME_MS, 0])
  })
})

it.each([
  [48_000, 6_000],
  [48_000, 4_100],
  [48_000, 7_900],
  [44_100, 6_000],
  [16_000, 6_000],
])('at %i Hz a tone of %i Hz does not come back as a lower one', (rate, hz) => {
  const signal = heard(tone(hz, rate, 1.04), rate)
  const loudest = Math.max(...signal.map(Math.abs))
  expect(db(loudest / 0.5)).toBeLessThan(-50)
})

it('does not depend on the size of its blocks', () => {
  const samples = tone(1_000, 44_100, 0.5)
  const whole = new ToVoiceRate(44_100).take(samples)
  const down = new ToVoiceRate(44_100)
  const pieces: number[] = []
  for (let at = 0, size = 1; at < samples.length; at += size, size = (size * 7) % 401) {
    pieces.push(...down.take(samples.subarray(at, at + size)))
  }
  expect(pieces).toEqual([...whole])
})

it('starts again with the rate of another microphone, and refuses one too low for a voice', () => {
  const frames = new VoiceFrames()
  expect(frames.take(tone(400, 48_000, 0.2), 48_000)).toHaveLength(5)
  expect(frames.take(tone(400, 16_000, 0.2), 16_000)).toHaveLength(5)
  expect(() => frames.take(new Float32Array(10), 4_000)).toThrow(RangeError)
})
