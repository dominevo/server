import type { DeviceHistoryQueryResult, DeviceHistorySeriesInfo } from '@dominevo/types'
import { expect, it } from 'vitest'
import { dayOf } from '../use-day-series'

const MINUTE_MS = 60_000
const info = (source: DeviceHistorySeriesInfo['source']): DeviceHistorySeriesInfo => ({
  key: 'k',
  scope: '',
  kind: 'gauge',
  unit: '%',
  values: null,
  displayName: 'K',
  firstTs: 0,
  lastTs: 0,
  source,
})
const raw = (
  ...points: readonly (readonly [t: number, v: number])[]
): DeviceHistoryQueryResult => ({
  resolution: 'raw',
  truncated: false,
  series: [
    {
      scope: '',
      before: null,
      derivedFrom: null,
      points: points.map(([t, v]) => ({
        t,
        samples: 1,
        min: v,
        max: v,
        mean: v,
        twMean: v,
        last: v,
        delta: null,
        state: null,
        states: null,
      })),
    },
  ],
})

it('stops the line where nobody measured, and says no value of now after it', () => {
  const day = dayOf(info('addon'), raw([0, 5], [5_000, 6], [60 * MINUTE_MS, 9]), 0, 120 * MINUTE_MS)
  expect(day.points.map(({ v }) => v)).toEqual([5, 6, null, 9])
  expect(day.range).toEqual({ low: 5, high: 9 })
  expect(day.last).toBeNull()
})

it('holds the value of a device that tells only changes', () => {
  const day = dayOf(info('cap'), raw([0, 5], [60 * MINUTE_MS, 9]), 0, 120 * MINUTE_MS)
  expect(day.points.map(({ v }) => v)).toEqual([5, 9, 9])
  expect(day.last).toBe(9)
})
