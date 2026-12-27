import { describe, expect, it } from 'vitest'
import { CARRIER_WAITING_MAX_BYTES, PIECE_BYTES } from '../limits.js'
import { LinkMeter } from '../link-meter.js'

/** What was handed over before the speed was known has left by then, on the slowest link here. */
const SETTLED_MS = 3_000

/** A link that takes one piece every `pieceMs` and answers `roundTripMs` later. */
function feed(meter: LinkMeter, pieceMs: number, roundTripMs: number, forMs: number, from = 0) {
  let freeAt = from
  let handed = meter.handedBytes
  let ranEmpty = 0
  const arrivals: { readonly at: number; readonly total: number }[] = []
  for (let now = from; now < from + forMs; now += 1) {
    while (arrivals[0] !== undefined && arrivals[0].at <= now) {
      meter.confirmed(arrivals.shift()?.total ?? 0, now)
    }
    if (now > from + SETTLED_MS && meter.unconfirmedBytes === 0) ranEmpty += 1
    while (meter.hasRoom) {
      meter.handed(PIECE_BYTES, now)
      handed += PIECE_BYTES
      freeAt = Math.max(freeAt, now) + pieceMs
      arrivals.push({ at: freeAt + roundTripMs, total: handed })
    }
  }
  return { queuedMs: freeAt - (from + forMs), sent: handed, ranEmpty }
}

describe('what waits before the wire', () => {
  it('is everything unconfirmed until the link was seen busy', () => {
    const meter = new LinkMeter()
    meter.handed(1_000, 0)
    expect(meter.waitingBytes).toBe(1_000)
    while (meter.hasRoom) meter.handed(PIECE_BYTES, 0)
    expect(meter.unconfirmedBytes).toBeLessThanOrEqual(CARRIER_WAITING_MAX_BYTES)
  })

  it.each([
    { roundTripMs: 6, name: 'at home' },
    { roundTripMs: 100, name: 'far away' },
  ])('keeps a slow link full with a short queue, $name', ({ roundTripMs }) => {
    // 16 KB in 7 ms is about 19 Mbit/s.
    const { queuedMs, sent } = feed(new LinkMeter(), 7, roundTripMs, 5_000)
    expect(sent / PIECE_BYTES).toBeGreaterThan((5_000 / 7) * 0.9)
    expect(queuedMs).toBeLessThanOrEqual(35)
  })

  it.each([
    { pieceMs: 7, roundTripMs: 6 },
    { pieceMs: 14, roundTripMs: 60 },
    { pieceMs: 26, roundTripMs: 6 },
    { pieceMs: 26, roundTripMs: 60 },
    { pieceMs: 130, roundTripMs: 60 },
  ])('empties a link that stays as it is once in 30 s at most: $pieceMs ms a piece, $roundTripMs ms', ({
    pieceMs,
    roundTripMs,
  }) => {
    expect(feed(new LinkMeter(), pieceMs, roundTripMs, 30_000).ranEmpty).toBeLessThanOrEqual(1)
  })

  it('follows a link that becomes slower', () => {
    const meter = new LinkMeter()
    feed(meter, 2, 50, 3_000)
    const { queuedMs } = feed(meter, 14, 50, 3_000, 3_200)
    expect(queuedMs).toBeLessThanOrEqual(60)
  })

  it.each([
    20, 100,
  ])('is not fooled by confirmations held back and then sent together, %s ms', (roundTripMs) => {
    const meter = new LinkMeter()
    const onTheWay: { readonly at: number; readonly total: number }[] = []
    let freeAt = 0
    let longestMs = 0
    for (let now = 0; now < 8_000; now += 1) {
      // The way back stands still for 60 ms twice a second; then one comes every millisecond.
      const next = now % 500 < 60 ? undefined : onTheWay[0]
      if (next !== undefined && next.at <= now) {
        meter.confirmed(next.total, now)
        onTheWay.shift()
      }
      while (meter.hasRoom) {
        meter.handed(PIECE_BYTES, now)
        freeAt = Math.max(freeAt, now) + 7
        onTheWay.push({ at: freeAt + roundTripMs, total: meter.handedBytes })
      }
      if (now > 1_000) longestMs = Math.max(longestMs, freeAt - now)
    }
    expect(longestMs).toBeLessThanOrEqual(75)
  })

  it('believes no total that steps back or runs ahead', () => {
    const meter = new LinkMeter()
    meter.handed(1_000, 0)
    expect(meter.confirmed(600, 1)).toBe(true)
    expect(meter.confirmed(500, 2)).toBe(false)
    expect(meter.confirmed(Number.NaN, 2)).toBe(false)
    expect(meter.unconfirmedBytes).toBe(400)
    expect(meter.confirmed(5_000, 3)).toBe(false)
    expect(meter.unconfirmedBytes).toBe(400)
    expect(meter.confirmed(1_000, 3)).toBe(true)
    expect(meter.hasArrived(1_000)).toBe(true)
    expect(meter.hasArrived(1_001)).toBe(false)
  })
})
