import { describe, expect, it } from 'vitest'
import { LATE_WATCHED_MS, LineLateness } from '../line-lateness'

const part = { feed: 1 }

/** Pictures every 40 ms from `from`; `lateAt` says by how much the one of that moment is late. */
function arrives(
  line: LineLateness,
  from: number,
  until: number,
  lateAt: (timeMs: number) => number = () => 0,
): number {
  let overs = 0
  for (let timeMs = from; timeMs < until; timeMs += 40) {
    if (line.arrived(timeMs + lateAt(timeMs), part, timeMs)) overs += 1
  }
  return overs
}

/** Held back from `at` for `ms`: what was taken then arrives when that is over. */
const bunchAt =
  (at: number, ms: number) =>
  (timeMs: number): number =>
    timeMs >= at && timeMs < at + ms ? at + ms - timeMs : 0

describe('how late a line is', () => {
  it('is nothing to wait for after one bunch, and is after two', () => {
    const line = new LineLateness()
    expect(arrives(line, 0, 6_000, bunchAt(5_000, 640))).toBe(1)
    expect(line.tally).toEqual({ lateBunches: 1, longestLateMs: 640 })
    expect(line.neededMs(6_000)).toBeNull()
    arrives(line, 6_000, 10_000, bunchAt(9_000, 400))
    // The latest of them, and something to spare.
    expect(line.neededMs(10_000)).toBe(740)
    expect(line.tally).toEqual({ lateBunches: 2, longestLateMs: 640 })
  })

  it('is waited for as long as a bunch is remembered, and then not any more', () => {
    const line = new LineLateness()
    arrives(line, 0, 10_000, (timeMs) => bunchAt(5_000, 640)(timeMs) + bunchAt(9_000, 640)(timeMs))
    expect(line.neededMs(10_000)).toBe(740)
    arrives(line, 10_000, 9_000 + LATE_WATCHED_MS)
    // The first is forgotten: one that is held already stays for the other.
    expect(line.neededMs(9_000 + LATE_WATCHED_MS)).toBe(740)
    arrives(line, 9_000 + LATE_WATCHED_MS, 11_000 + LATE_WATCHED_MS)
    expect(line.neededMs(11_000 + LATE_WATCHED_MS)).toBeNull()
  })

  it('takes neither the wobble of a line nor a clock that runs apart for a bunch', () => {
    const line = new LineLateness()
    // A camera whose clock loses a fifth of a millisecond each second: 180 ms in a quarter of an hour.
    arrives(line, 0, 900_000, (timeMs) => timeMs / 5_000 + (timeMs % 200 === 0 ? 120 : 0))
    expect(line.tally.lateBunches).toBe(0)
    expect(line.neededMs(900_000)).toBeNull()
  })

  it('learns again what in time is after the page was away, and for another stream', () => {
    const line = new LineLateness()
    arrives(line, 0, 2_000)
    line.forget()
    arrives(line, 2_000, 4_000, () => 5_000)
    line.arrived(90_000, { feed: 1 }, 4_000)
    expect(line.tally.lateBunches).toBe(0)
  })
})
