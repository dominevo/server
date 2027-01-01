/**
 * The line of a test: what a loss costs an ordered carrier, and that the order is kept, to the end of
 * the connection and on the way back (planning#1792).
 */
import type { LiveTestLine, MediaByeReason } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { FakeClock } from '../../media-session/__tests__/fixtures/fake-clock.js'
import type { MediaCarrier } from '../../media-session/index.js'
import type { SessionClock } from '../../media-session/session-clock.js'
import { ShapedLine, shapeCarrier } from '../shaped-line.js'

const LOSSY: LiveTestLine = { kind: 'lossy', lossPercent: 3, roundTripMs: 80 }
const LOST = 0.01
const KEPT = 0.99

/** These draws, in this order; whatever is drawn after them is kept. */
const drawn = (...draws: number[]): (() => number) => {
  let next = 0
  return () => draws[next++] ?? KEPT
}

/** The same numbers every time, spread over 0 to 1. */
const scattered = (): (() => number) => {
  let state = 1
  return () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
}

function recording(): { carrier: MediaCarrier; said: string[] } {
  const said: string[] = []
  const carrier: MediaCarrier = {
    kind: 'web-socket',
    send: (message) => void said.push(typeof message === 'string' ? message : 'bytes'),
    close: (reason: MediaByeReason | null) => void said.push(`close ${reason}`),
  }
  return { carrier, said }
}

describe('what a loss costs', () => {
  it('is one round trip for all the packets that were lost together', () => {
    const line = new ShapedLine(LOSSY, new FakeClock(), drawn(LOST, KEPT, LOST, KEPT, LOST))
    expect(line.carries(3_000)).toBe(100 + 40)
    // Whole, and behind the one that is repaired.
    expect(line.carries(100)).toBe(100 + 40)
  })

  it('is another round trip for a packet that is lost again', () => {
    const line = new ShapedLine(LOSSY, new FakeClock(), drawn(LOST, LOST))
    expect(line.carries(1_000)).toBe(2 * 100 + 40)
  })

  it('ends also on a line that loses everything', () => {
    const line = new ShapedLine({ ...LOSSY, lossPercent: 100 }, new FakeClock(), () => LOST)
    expect(line.carries(1_000)).toBeLessThan(2_000)
  })

  it('does not add up while the rate allows what is sent', () => {
    const clock = new FakeClock()
    const line: LiveTestLine = { kind: 'lossy', lossPercent: 5, roundTripMs: 200, kbps: 4_000 }
    const shaped = new ShapedLine(line, clock, scattered())
    // A minute of 2.9 Mbit/s.
    const delays = Array.from({ length: 1_800 }, () => {
      const delay = shaped.carries(12_000)
      clock.advance(1_000 / 30)
      return delay
    })
    expect(Math.max(...delays)).toBeLessThan(1_500)
  })
})

describe('the order on the line', () => {
  it('is kept where a timer cuts the fraction of its delay off', () => {
    const time = new FakeClock()
    const clock: SessionClock = {
      now: () => time.now(),
      wallNow: () => time.wallNow(),
      after: (ms, run) => time.after(Math.trunc(ms), run),
    }
    const { carrier, said } = recording()
    const shaped = shapeCarrier(carrier, { kind: 'slow', kbps: 800, roundTripMs: 0 }, clock)
    shaped.carrier.send('a'.repeat(1_000))
    time.advance(0.1)
    shaped.carrier.send('bbbbb')
    time.advance(20)
    expect(said.map((message) => message[0])).toEqual(['a', 'b'])
  })

  it('ends the connection behind what was said before, as late as that', () => {
    const clock = new FakeClock()
    const { carrier, said } = recording()
    const shaped = shapeCarrier(carrier, { kind: 'slow', kbps: 800, roundTripMs: 100 }, clock)
    shaped.carrier.send('bye')
    shaped.carrier.close('access-changed')
    shaped.carrier.send('late')
    clock.advance(49)
    expect(said).toEqual([])
    clock.advance(10)
    expect(said).toEqual(['bye', 'close access-changed'])
  })

  it('frees at once a connection that takes nothing', () => {
    const clock = new FakeClock()
    const { carrier, said } = recording()
    const shaped = shapeCarrier(carrier, { kind: 'slow', kbps: 800, roundTripMs: 100 }, clock)
    shaped.carrier.send('picture')
    shaped.carrier.close(null)
    clock.advance(1_000)
    expect(said).toEqual(['close null'])
  })

  it("hands over the page's acknowledgement as late as the way back makes it", () => {
    const clock = new FakeClock()
    const { carrier } = recording()
    const shaped = shapeCarrier(carrier, { kind: 'slow', kbps: 800, roundTripMs: 200 }, clock)
    const told: number[] = []
    shaped.acked(() => void told.push(clock.now()))
    clock.advance(99)
    expect(told).toEqual([])
    clock.advance(1)
    expect(told).toEqual([100])
  })
})
