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

describe('a message that left alone and was answered late', () => {
  /** Messages that leave alone on a path of 80 ms, one after the other. */
  function known(): { readonly meter: LinkMeter; lone(at: number, tookMs: number): void } {
    const meter = new LinkMeter()
    const lone = (at: number, tookMs: number): void => {
      meter.handed(1_000, at)
      meter.confirmed(meter.handedBytes, at + tookMs)
    }
    lone(0, 80)
    lone(100, 80)
    return { meter, lone }
  }

  it('is not taken for a longer path: it may have been sent twice on its way', () => {
    const { meter, lone } = known()
    lone(200, 240)
    expect(meter.roundTrip).toBe(80)
    lone(500, 80)
    lone(600, 320)
    expect(meter.roundTrip).toBe(80)
  })

  it('lets the connection run empty, so that the next message says which it was', () => {
    const { meter } = known()
    meter.handed(1_000, 200)
    meter.handed(PIECE_BYTES, 210)
    meter.confirmed(1_000 + 2_000, 440)
    expect(meter.unconfirmedBytes).toBe(PIECE_BYTES)
    expect(meter.hasRoom).toBe(false)
    meter.confirmed(meter.handedBytes, 450)
    expect(meter.hasRoom).toBe(true)
  })

  it('is believed with the next one that is late too, and the shorter of the two is the path', () => {
    const { meter, lone } = known()
    lone(200, 240)
    lone(500, 200)
    expect(meter.roundTrip).toBe(200)
  })
})
