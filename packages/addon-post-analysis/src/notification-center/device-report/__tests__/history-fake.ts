/** A scripted `device-history` for the device-report specs: answers per series key. */
import type { DeviceHistoryQueryResult } from '@dominevo/types'
import type { DeviceReportHistoryPort } from '../device-report-read.js'

type Point = DeviceHistoryQueryResult['series'][number]['points'][number]

const point = (t: number, over: Partial<Point>): Point => ({
  t,
  samples: 1,
  mean: null,
  twMean: null,
  min: 0,
  max: 0,
  last: null,
  delta: null,
  state: null,
  states: null,
  ...over,
})

export interface FakeQueryInput {
  readonly deviceId: number
  readonly key: string
  readonly from: number
  readonly to: number
  readonly resolution: '5m' | '1h'
}

/** A counter read: `deltas` become points, `before` the value held before the window. */
export function counterResult(
  deltas: readonly (number | null)[],
  opts: {
    before?: number | null
    beforeT?: number
    truncated?: boolean
    resolution?: '5m' | '1h'
  } = {},
): DeviceHistoryQueryResult {
  const before = opts.before ?? null
  return {
    resolution: opts.resolution ?? '5m',
    truncated: opts.truncated ?? false,
    series: [
      {
        scope: '',
        before: before === null ? null : { t: opts.beforeT ?? 0, value: before, state: null },
        derivedFrom: null,
        points: deltas.map((d, i) => point(i * 300_000, { delta: d })),
      },
    ],
  }
}

/** A gauge read whose final point holds `last` (null: no points, only the held value). */
export function gaugeResult(
  last: number | null,
  held: number | null = null,
): DeviceHistoryQueryResult {
  return {
    resolution: '5m',
    truncated: false,
    series: [
      {
        scope: '',
        before: held === null ? null : { t: 0, value: held, state: null },
        derivedFrom: null,
        points: last === null ? [] : [point(300_000, { last })],
      },
    ],
  }
}

export type SeriesScript = Readonly<Record<string, DeviceHistoryQueryResult | 'throw'>>

export interface FakeHistory extends DeviceReportHistoryPort {
  readonly queries: FakeQueryInput[]
  listFails: boolean
}

/** Series keys are the part after `cap:energy-system.`. */
export function fakeHistory(script: SeriesScript): FakeHistory {
  const queries: FakeQueryInput[] = []
  const history: FakeHistory = {
    queries,
    listFails: false,
    listSeries: async () => {
      if (history.listFails) throw new Error('list down')
      return Object.keys(script).map((field) => ({ key: `cap:energy-system.${field}`, scope: '' }))
    },
    query: async (input) => {
      queries.push(input)
      const hit = script[input.key.replace('cap:energy-system.', '')]
      if (hit === undefined || hit === 'throw') throw new Error('read down')
      return hit
    },
  }
  return history
}
