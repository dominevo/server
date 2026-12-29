import { expect, it } from 'vitest'
import { ENCODED_FRAME_MS, EncoderTimeline } from '../encoder-timeline.js'
import { SoundClock } from '../sound-clock.js'

const FRAME = 20

/** Places a frame per arrival. */
const placed = (clock: SoundClock, arrivals: readonly number[]): readonly number[] =>
  arrivals.map((at) => clock.place(FRAME, at))

const every = (from: number, count: number): readonly number[] =>
  Array.from({ length: count }, (_, n) => from + n * FRAME)

it('counts samples from the first frame, however unevenly they arrive', () => {
  const uneven = every(1_000, 50).map((at, n) => at + [0, 35, 90, 12][n % 4]!)
  expect(placed(new SoundClock(), uneven)).toEqual(every(980, 50))
})

it('does not jump for a line that stood still and then gives all it held', () => {
  const clock = new SoundClock()
  placed(clock, every(1_000, 10))
  const atOnce = every(1_200, 30).map((at) => Math.max(at, 1_700))
  expect(placed(clock, atOnce)).toEqual(every(1_180, 30))
})

it('jumps once over sound that never came, and counts on from there', () => {
  const clock = new SoundClock()
  placed(clock, every(1_000, 10))
  const after = placed(clock, every(3_000, 60))
  const steps = after.slice(1).map((at, n) => at - after[n]!)
  expect(steps.filter((step) => step !== FRAME)).toEqual([1_800 + FRAME])
  expect(after.at(-1)).toBe(3_000 + 59 * FRAME - FRAME)
})

it('goes back at once when the first frame had come late', () => {
  const clock = new SoundClock()
  expect(clock.place(FRAME, 1_500)).toBe(1_480)
  expect(clock.place(FRAME, 1_200)).toBe(1_180)
  expect(clock.place(FRAME, 1_220)).toBe(1_200)
})

it('takes the frame of silence of our encoder off', () => {
  const timeline = new EncoderTimeline()
  for (const at of every(5_000, 40)) timeline.fed(FRAME, at)
  expect([timeline.frame(), timeline.frame(), timeline.frame()]).toEqual([
    null,
    5_000,
    5_000 + ENCODED_FRAME_MS,
  ])
})

it('follows a jump of what it was fed', () => {
  const timeline = new EncoderTimeline()
  timeline.fed(ENCODED_FRAME_MS, 1_000)
  timeline.fed(ENCODED_FRAME_MS, 9_000)
  timeline.fed(ENCODED_FRAME_MS, 9_000 + ENCODED_FRAME_MS)
  expect([1, 2, 3, 4].map(() => timeline.frame())).toEqual([
    null,
    1_000,
    9_000,
    9_000 + ENCODED_FRAME_MS,
  ])
})
