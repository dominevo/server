/**
 * planning#1498 — one item's level series out of a `device-history` answer.
 */
import { describe, expect, it } from 'vitest'
import { levelSeriesOf } from '../boot/consumable-level-series.js'

const point = (t: number, last: number | null) => ({
  t,
  samples: 1,
  mean: last,
  twMean: null,
  min: last ?? 0,
  max: last ?? 0,
  last,
  delta: null,
  state: null,
  states: null,
})

describe('levelSeriesOf', () => {
  it('takes the series of the item, drops unknown points and keeps the held value', () => {
    const series = levelSeriesOf(
      [
        { scope: 'other', before: null, points: [point(1, 50)], derivedFrom: null },
        {
          scope: 'water',
          before: { t: 5, value: 80, state: null },
          points: [point(10, 2.4), point(20, null), point(30, 0.1)],
          derivedFrom: null,
        },
      ],
      'water',
    )
    expect(series).toEqual({
      before: { t: 5, value: 80 },
      samples: [
        { t: 10, value: 2.4 },
        { t: 30, value: 0.1 },
      ],
    })
  })

  it('an unknown held value is no held value, and a missing series is null', () => {
    const answer = [
      { scope: 'water', before: { t: 5, value: null, state: null }, points: [], derivedFrom: null },
    ]
    expect(levelSeriesOf(answer, 'water')?.before).toBeNull()
    expect(levelSeriesOf(answer, 'salt')).toBeNull()
  })
})
