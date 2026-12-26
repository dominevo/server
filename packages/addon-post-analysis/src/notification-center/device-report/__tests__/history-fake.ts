/** A scripted `device-history` for the device-report specs: answers per series key. */
import type { DeviceHistoryQueryResult } from '@dominevo/types'
import {
  type DeviceReportHistoryPort,
  deviceReportWindow,
  type EnergyReport,
  type PeakLine,
  type PowerPeaks,
} from '../device-report-read.js'
import { computeEnergyShares } from '../device-report-shares.js'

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

/** A counter of the 5-minute tier that moves by `at(bucket)`, or not at all for null. */
export function counterOver(
  at: (t: number) => number | null,
  before: { readonly t: number; readonly value: number } | null = null,
): ScriptedRead {
  return ({ from, to, resolution }) => {
    const width = TIER_MS[resolution]
    const points: Point[] = []
    for (let t = Math.floor(from / width) * width; t <= to; t += width) {
      const delta = at(t)
      if (delta !== null) points.push(point(t, { delta }))
    }
    return {
      resolution,
      truncated: false,
      series: [
        {
          scope: '',
          before:
            before === null
              ? { t: from - width, value: 100, state: null }
              : { ...before, state: null },
          derivedFrom: null,
          points,
        },
      ],
    }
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

/**
 * A counter as the real store holds it: one delta per bucket START. A read answers
 * the buckets whose start lies in `[bucketStartOf(tier, from), to]`, `to` INCLUSIVE
 * (`history-query.ts` `readRollups(tier, id, lower, input.to)`), so a caller that
 * hands the store an unaligned `from` or an exclusive-looking `to` over-reads.
 */
export interface StoredCounter {
  readonly kind: 'stored'
  readonly buckets: readonly { readonly t: number; readonly delta: number }[]
}

const TIER_MS = { '5m': 300_000, '1h': 3_600_000 } as const

/** An answer that depends on the window asked for. */
export type ScriptedRead = (input: FakeQueryInput) => DeviceHistoryQueryResult

export type SeriesScript = Readonly<
  Record<string, DeviceHistoryQueryResult | StoredCounter | ScriptedRead | 'throw'>
>

function isStored(hit: DeviceHistoryQueryResult | StoredCounter): hit is StoredCounter {
  return 'kind' in hit
}

function storedRead(stored: StoredCounter, input: FakeQueryInput): DeviceHistoryQueryResult {
  const width = TIER_MS[input.resolution]
  const lower = Math.floor(input.from / width) * width
  const points = stored.buckets
    .filter((b) => b.t >= lower && b.t <= input.to)
    .map((b) => point(b.t, { delta: b.delta }))
  return {
    resolution: input.resolution,
    truncated: false,
    series: [{ scope: '', before: null, derivedFrom: null, points }],
  }
}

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
      if (typeof hit === 'function') return hit(input)
      return isStored(hit) ? storedRead(hit, input) : hit
    },
  }
  return history
}

/** A power gauge read: one point per `[t, min, max]` triple. */
export function powerResult(
  rows: readonly (readonly [t: number, min: number, max: number])[],
  opts: { truncated?: boolean } = {},
): DeviceHistoryQueryResult {
  return {
    resolution: '5m',
    truncated: opts.truncated ?? false,
    series: [
      {
        scope: '',
        before: null,
        derivedFrom: null,
        points: rows.map(([t, min, max]) => point(t, { min, max, mean: (min + max) / 2 })),
      },
    ],
  }
}

/** A gauge of the 5-minute tier: `at` answers a bucket's mean, or null for a bucket with no row. */
export function gaugeOver(at: (t: number) => number | null, held?: number): ScriptedRead {
  return ({ from, to, resolution }) => {
    const width = TIER_MS[resolution]
    const points: Point[] = []
    for (let t = Math.floor(from / width) * width; t <= to; t += width) {
      const w = at(t)
      if (w !== null) points.push(point(t, { min: w, max: w, mean: w, twMean: w, last: w }))
    }
    const before = held === undefined ? null : { t: from - width, value: held, state: null }
    return {
      resolution,
      truncated: false,
      series: [{ scope: '', before, derivedFrom: null, points }],
    }
  }
}

/** A report as the read step answers it, for the specs of the figures, chart and delivery. */

const ABSENT_PEAK: PeakLine = { kind: 'absent' }
export const noPeaks: PowerPeaks = { max: ABSENT_PEAK, min: ABSENT_PEAK }

export function reportFixture(over: Partial<EnergyReport> = {}): EnergyReport {
  const line = (value: number): { kind: 'value'; value: number } => ({ kind: 'value', value })
  return {
    window: deviceReportWindow(Date.UTC(2026, 11, 10, 8), 24),
    producedKwh: line(20),
    exportedKwh: line(6),
    importedKwh: line(4),
    houseKwh: line(16),
    heatPumpKwh: line(4),
    chargedKwh: line(5),
    dischargedKwh: line(3),
    selfConsumptionPct: line(70),
    socPct: line(72),
    storedKwh: line(7.2),
    capacityKwh: line(10),
    peaks: {
      solar: {
        max: { kind: 'value', valueW: 4200, atMs: Date.UTC(2026, 11, 9, 12, 5) },
        min: ABSENT_PEAK,
      },
      house: {
        max: { kind: 'value', valueW: 2900, atMs: Date.UTC(2026, 11, 9, 18, 0) },
        min: ABSENT_PEAK,
      },
      grid: {
        max: { kind: 'value', valueW: 1800, atMs: Date.UTC(2026, 11, 9, 19, 0) },
        min: { kind: 'value', valueW: -3900, atMs: Date.UTC(2026, 11, 9, 12, 30) },
      },
      heatPump: {
        max: { kind: 'value', valueW: 1100, atMs: Date.UTC(2026, 11, 9, 6, 0) },
        min: ABSENT_PEAK,
      },
      storage: {
        max: { kind: 'value', valueW: 2500, atMs: Date.UTC(2026, 11, 9, 11, 0) },
        min: { kind: 'value', valueW: -2100, atMs: Date.UTC(2026, 11, 9, 20, 0) },
      },
    },
    shares: computeEnergyShares({
      producedKwh: 20,
      exportedKwh: 6,
      importedKwh: 4,
      houseKwh: 16,
      heatPumpKwh: 4,
      hasHeatPump: true,
      chargedKwh: 5,
      dischargedKwh: 3,
    }),
    failedReads: 0,
    uncovered: null,
    curve: [100, 0, 900, 3200, 1100, 0].map((solar, at) => ({
      fromMs: Date.UTC(2026, 11, 9, 8) + at * 4 * 3_600_000,
      solarW: line(solar),
      houseW: line(400 + at * 100),
    })),
    ...over,
  }
}
