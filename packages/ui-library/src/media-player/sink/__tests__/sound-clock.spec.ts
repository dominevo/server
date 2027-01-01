/**
 * The place of sound that has no picture to follow.
 *
 * Disarm (each was run): the moment taken from the newest arrival -> "a late frame"; `hold` ignored ->
 * "is held back"; the quickest arrival of all time -> "a camera whose clock is slower"; no look back -> "another clock".
 */
import { describe, expect, it } from 'vitest'
import { SOUND_BEHIND_MS, SOUND_HOLD_MAX_MS, SoundClock } from '../sound-clock'

function clockAt(start = 50_000): {
  clock: SoundClock
  passes: (ms: number) => void
  now: () => number
} {
  let at = start
  return { clock: new SoundClock(() => at), passes: (ms) => void (at += ms), now: () => at }
}

describe('the clock of sound without pictures', () => {
  it('has no moment before the first frame of its stream, and none of another stream', () => {
    const { clock } = clockAt()
    expect(clock.moment).toBeNull()
    const before = clock.begins()
    const part = clock.begins()
    clock.arrived(before, 0)
    expect(clock.moment).toBeNull()
    clock.arrived(part, 0)
    expect(clock.moment).toEqual({ part, timeMs: -SOUND_BEHIND_MS, rate: 1 })
  })

  it('runs by the clock of the page, behind what arrived', () => {
    const { clock, passes } = clockAt()
    const part = clock.begins()
    for (let frame = 0; frame < 50; frame += 1) {
      clock.arrived(part, 7_000 + frame * 64)
      passes(64)
    }
    expect(clock.moment).toEqual({ part, timeMs: 7_000 + 50 * 64 - SOUND_BEHIND_MS, rate: 1 })
  })

  it('is not moved by a late frame, nor by frames that come many at once', () => {
    const { clock, passes } = clockAt()
    const part = clock.begins()
    clock.arrived(part, 0)
    passes(64)
    clock.arrived(part, 64)
    passes(64 + 300)
    // Three that waited on the way, at once.
    for (const timeMs of [128, 192, 256]) clock.arrived(part, timeMs)
    expect(clock.moment?.timeMs).toBe(128 + 300 - SOUND_BEHIND_MS)
  })

  it('is held back for sound that arrives too late, slowly, and no further than its limit', () => {
    const { clock, passes } = clockAt()
    const part = clock.begins()
    clock.arrived(part, 0)
    const from = clock.moment?.timeMs ?? 0
    clock.hold(100)
    passes(100)
    expect(clock.moment).toEqual({ part, timeMs: from + 95, rate: 0.95 })
    passes(4_000)
    expect(clock.moment?.timeMs).toBe(from + 4_100 - 100)
    passes(100)
    expect(clock.moment).toEqual({ part, timeMs: from + 4_200 - 100, rate: 1 })
    clock.hold(10_000)
    passes(60_000)
    expect(clock.moment?.timeMs).toBe(from + 64_200 - SOUND_HOLD_MAX_MS)
    clock.hold(null)
    passes(60_000)
    expect(clock.moment?.timeMs).toBe(from + 124_200)
  })

  it('never stands and never steps back while it is brought to its place', () => {
    const { clock, passes } = clockAt()
    const part = clock.begins()
    clock.arrived(part, 0)
    clock.hold(300)
    let before = clock.moment?.timeMs ?? 0
    for (let tick = 0; tick < 100; tick += 1) {
      passes(100)
      const timeMs = clock.moment?.timeMs ?? 0
      expect(timeMs - before).toBeGreaterThanOrEqual(95)
      before = timeMs
    }
  })

  it.each([
    ['slower', 64.064],
    ['faster', 63.936],
  ])('follows a camera whose clock is %s than that of the page', (_, everyMs) => {
    const { clock, passes } = clockAt()
    const part = clock.begins()
    // A thousandth off: two seconds in the half hour this goes on.
    for (let frame = 0; frame < 30_000; frame += 1) {
      clock.arrived(part, frame * 64)
      passes(everyMs)
      void clock.moment
    }
    const behind = 29_999 * 64 + 64 - (clock.moment?.timeMs ?? 0)
    expect(behind).toBeGreaterThan(SOUND_BEHIND_MS - 20)
    expect(behind).toBeLessThan(SOUND_BEHIND_MS + 20)
  })

  it('goes at once to the place of another clock in the same stream', () => {
    const { clock, passes } = clockAt()
    const part = clock.begins()
    clock.arrived(part, 900_000)
    passes(64)
    clock.arrived(part, 5_000)
    expect(clock.moment?.timeMs).toBe(5_000 - SOUND_BEHIND_MS)
  })
})
