/** Which window a timed summary owes, over a clock change both ways (D1291). */
import { describe, expect, it } from 'vitest'
import type { NcSchedule } from '../../../capabilities/notification-rules.cap.js'
import { lastSummaryWindow } from '../summary-window.js'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
/** Berlin: the clock goes from 02:00 to 03:00 at 01:00 UTC, and back from 03:00 at 01:00 UTC. */
const SPRING = Date.UTC(2026, 2, 29, 1)
const AUTUMN = Date.UTC(2026, 9, 25, 1)

/** A send time of the day, as the editor stores it: a window of one minute that ends then. */
function at(hour: number, minute = 0): NcSchedule['windows'][number] {
  const endMinute = hour * 60 + minute
  return { days: EVERY_DAY, startMinute: endMinute - 1, endMinute }
}

/** The ends of every window a tick every ten minutes sees in that span, each once. */
function endsSeen(windows: NcSchedule['windows'], fromMs: number, toMs: number): number[] {
  const ends = new Set<number>()
  for (let nowMs = fromMs; nowMs <= toMs; nowMs += 10 * MIN) {
    const window = lastSummaryWindow({
      schedule: { windows, timezone: 'Europe/Berlin' },
      nowMs,
      lookbackMs: 5 * HOUR,
    })
    if (window !== null) ends.add(window.endMs)
  }
  return [...ends]
}

describe('the hour the clock skips', () => {
  it.each([
    [2, 1],
    [2, 30],
    [3, 0],
  ])('a send time of %i:%i leaves when the clock jumps, once', (hour, minute) => {
    expect(endsSeen([at(hour, minute)], SPRING - 2 * HOUR, SPRING + 8 * HOUR)).toEqual([SPRING])
  })

  it('a send time before or after it is where it always was', () => {
    expect(endsSeen([at(1, 59)], SPRING - HOUR, SPRING + 4 * HOUR)).toEqual([SPRING - MIN])
    expect(endsSeen([at(19)], SPRING, SPRING + 20 * HOUR)).toEqual([SPRING + 16 * HOUR])
  })

  it('a later window of the day still takes its place', () => {
    expect(endsSeen([at(2, 30), at(5)], SPRING, SPRING + 4 * HOUR)).toEqual([
      SPRING,
      SPRING + 2 * HOUR,
    ])
  })

  it('a send time of another weekday does not leave at the jump', () => {
    const monday = { ...at(2, 30), days: [1] }
    expect(endsSeen([monday], SPRING - HOUR, SPRING + 8 * HOUR)).toEqual([])
  })
})

describe('the hour the clock repeats', () => {
  it.each([
    [2, 1, AUTUMN - 59 * MIN],
    [2, 30, AUTUMN - 30 * MIN],
    [3, 0, AUTUMN],
  ])('a send time of %i:%i is one window', (hour, minute, endMs) => {
    expect(endsSeen([at(hour, minute)], AUTUMN - 3 * HOUR, AUTUMN + 8 * HOUR)).toEqual([endMs])
  })

  it('two send times in it are two windows, not four', () => {
    expect(endsSeen([at(2, 10), at(2, 40)], AUTUMN - 3 * HOUR, AUTUMN + 8 * HOUR)).toEqual([
      AUTUMN - 50 * MIN,
      AUTUMN - 20 * MIN,
    ])
  })

  it('a night that ends in it is one window', () => {
    const night = { days: EVERY_DAY, startMinute: 23 * 60, endMinute: 150 }
    expect(endsSeen([night], AUTUMN - 2 * HOUR, AUTUMN + 8 * HOUR)).toEqual([AUTUMN - 30 * MIN])
  })

  it('a send time before or after it is where it always was', () => {
    expect(endsSeen([at(1)], AUTUMN - 3 * HOUR, AUTUMN + HOUR)).toEqual([AUTUMN - 2 * HOUR])
    expect(endsSeen([at(19)], AUTUMN, AUTUMN + 20 * HOUR)).toEqual([AUTUMN + 17 * HOUR])
  })
})

it('a window older than the lookback is not owed', () => {
  const schedule = { windows: [at(7)], timezone: 'UTC' }
  const end = Date.UTC(2026, 5, 1, 7)
  const seen = (nowMs: number) => lastSummaryWindow({ schedule, nowMs, lookbackMs: 3 * HOUR })
  expect(seen(end + 2 * HOUR)?.endMs).toBe(end)
  expect(seen(end + 4 * HOUR)).toBeNull()
  expect(seen(end + DAY)?.endMs).toBe(end + DAY)
})
