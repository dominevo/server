/** The samples of a chart: what is not known is a gap, and the line reaches the real extremes. */
import type { DeviceHistoryQueryPoint, DeviceHistoryQueryResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { chartOf } from '../history/chart'

const point = (t: number, value: number, over: Partial<DeviceHistoryQueryPoint> = {}) => ({
  t,
  samples: 1,
  mean: value,
  twMean: value,
  min: value,
  max: value,
  last: value,
  delta: null,
  state: null,
  states: null,
  ...over,
})

const result = (
  points: readonly DeviceHistoryQueryPoint[],
  before: number | null = null,
): DeviceHistoryQueryResult => ({
  resolution: '5m',
  truncated: false,
  series: [
    {
      scope: '',
      derivedFrom: null,
      before: before === null ? null : { t: -1, value: before, state: null },
      points,
    },
  ],
})

const of = (source: 'cap' | 'addon', answered: DeviceHistoryQueryResult) =>
  chartOf({ info: { scope: '', source }, result: answered, from: 0, to: 40, slots: 4 })

describe('the samples of a chart', () => {
  it('leaves a gap where nothing was recorded, and never a zero', () => {
    const chart = of('addon', result([point(1, 5), point(31, 7)]))
    expect(chart?.samples).toEqual([5, null, null, 7])
    expect([chart?.low, chart?.high]).toEqual([5, 7])
  })

  it('holds a reading of a capability until the next, and is unknown before the first', () => {
    expect(of('cap', result([point(11, 5), point(31, 7)]))?.samples).toEqual([null, 5, 5, 7])
    expect(of('cap', result([point(21, 9)], 3))?.samples).toEqual([3, 3, 9, 9])
    expect(of('cap', result([], 3))?.samples).toEqual([3, 3, 3, 3])
  })

  it('reaches the lowest and highest reading, not only the means', () => {
    const chart = of('addon', result([point(1, 5, { min: 1 }), point(31, 7, { max: 12 })]))
    expect([chart?.low, chart?.high]).toEqual([1, 12])
    expect(chart?.samples).toEqual([1, null, null, 12])
  })

  it('has no chart where nothing at all was measured', () => {
    expect(of('cap', result([]))).toBeNull()
    expect(of('addon', result([], 3))).toBeNull()
  })
})
