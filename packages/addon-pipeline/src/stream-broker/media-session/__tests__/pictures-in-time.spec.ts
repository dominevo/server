import { describe, expect, it } from 'vitest'
import { PictureLedger } from '../picture-ledger.js'
import { StreamTimeline } from '../stream-timeline.js'

describe('the timeline of a stream', () => {
  it('starts at 0, counts what passed in the source, and goes on across a run', () => {
    const timeline = new StreamTimeline()
    expect(timeline.beginRun()).toBe(0)
    expect([0, 40, 80].map((ms) => timeline.place(ms).timeMs)).toEqual([0, 40, 80])
    const base = timeline.beginRun()
    expect(base).toBe(120)
    expect(timeline.place(0)).toEqual({ timeMs: base, durationMs: 0 })
    expect(timeline.place(40).timeMs).toBe(160)
  })

  it('a camera that steps its clock moves nothing, and a silence counts for one second at most', () => {
    const timeline = new StreamTimeline()
    timeline.place(0)
    timeline.place(40)
    expect(timeline.place(-3_600_000)).toEqual({ timeMs: 80, durationMs: 40 })
    expect(timeline.place(-3_599_960)).toEqual({ timeMs: 120, durationMs: 40 })
    expect(timeline.place(3_600_000)).toEqual({ timeMs: 160, durationMs: 40 })
    expect(timeline.place(3_605_000)).toEqual({ timeMs: 5_160, durationMs: 1_000 })
  })
})

describe('what a page has not confirmed', () => {
  it('is what waits and what was sent, until the newest number the page names', () => {
    const ledger = new PictureLedger()
    for (const number of [1, 2, 3]) {
      ledger.accepted(40)
      ledger.left(number, 40, number * 100)
    }
    ledger.accepted(40)
    expect(ledger.unconfirmedMs).toBe(160)
    ledger.confirmed(2)
    expect(ledger.unconfirmedMs).toBe(80)
    ledger.confirmed(1)
    expect(ledger.unconfirmedMs).toBe(80)
    expect(ledger.newestPosition).toBe(300)
    ledger.givenUp(40)
    ledger.confirmed(3)
    expect(ledger.unconfirmedMs).toBe(0)
  })

  it('goes round with the numbers', () => {
    const ledger = new PictureLedger()
    ledger.accepted(80)
    ledger.left(0xffff_ffff, 40, 1)
    ledger.left(0, 40, 2)
    ledger.confirmed(0xffff_ffff)
    expect(ledger.unconfirmedMs).toBe(40)
    ledger.confirmed(0)
    expect(ledger.unconfirmedMs).toBe(0)
  })
})
