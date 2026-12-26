import { describe, expect, it } from 'vitest'
import type { CounterMove, PartReads } from '../device-report-coverage.js'
import { movesPastRest } from '../device-report-rest.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const BUCKET = 5 * MINUTE
const FROM = 100 * HOUR
const window = { fromMs: FROM, toMs: FROM + 24 * HOUR, bucketMs: BUCKET }

interface Silent {
  readonly watts: number
  readonly moves: readonly CounterMove[]
  readonly stepKwh?: number
  /** How long before the window the power and the counter were last written. */
  readonly agoMs?: number
}

/** A part whose power wrote nothing in the window. */
function pastRest({ watts, moves, stepKwh = 0.01, agoMs = 10 * HOUR }: Silent): readonly number[] {
  const t = FROM - agoMs
  const reads: Pick<PartReads, 'power' | 'counters'> = {
    power: { kind: 'read', points: [], held: { value: watts, t } },
    counters: [
      { key: 'heatPump.energyKwh', kind: 'read', beforeMs: t, moves, stepKwh, last: null },
    ],
  }
  return [...movesPastRest(reads, window)]
}
/** `delta` every `everyMs`, for `hours` from the start of the window. */
const every = (everyMs: number, delta: number, hours = 24): readonly CounterMove[] =>
  Array.from({ length: (hours * HOUR) / everyMs }, (_, at) => ({ t: FROM + at * everyMs, delta }))

describe('a counter that grew while its part was silent at rest', () => {
  it('is explained by a small load under the deadband', () => {
    expect(pastRest({ watts: 0, moves: every(15 * MINUTE, 0.01) })).toEqual([])
  })

  it('is explained by one step of a coarse counter', () => {
    expect(pastRest({ watts: 0, moves: [{ t: FROM + HOUR, delta: 1 }], stepKwh: 1 })).toEqual([])
  })

  it('is explained by a load that went off just before the window, and not by an old one', () => {
    const moves = [
      { t: FROM, delta: 0.075 },
      { t: FROM + BUCKET, delta: 0.01 },
    ]
    expect(pastRest({ watts: 0, moves, agoMs: BUCKET })).toEqual([])
    const late = [{ t: FROM, delta: 0.3 }]
    expect(pastRest({ watts: 0, moves: late })).toEqual([FROM])
  })

  it('is not explained when it took hours of a real load at once', () => {
    const t = FROM + 12 * HOUR
    expect(pastRest({ watts: 0, moves: [{ t, delta: 0.5 }] })).toEqual([t])
  })

  it('is not explained when many steps of a coarse counter add up to a load', () => {
    // 0.1 kWh in ten minutes: 600 W, one step at a time.
    expect(pastRest({ watts: 0, moves: every(10 * MINUTE, 0.1, 4), stepKwh: 0.1 })).not.toEqual([])
  })

  it('is not judged beside a last value that is no rest', () => {
    expect(pastRest({ watts: 900, moves: every(BUCKET, 0.15) })).toEqual([])
  })
})
