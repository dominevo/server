/**
 * The power of a report's window, cut into a few parts with the mean of each (planning#1629).
 *
 * The history keeps a gauge only when it changes, so a stretch with no reading is either a value
 * that held (the sun at night) or nobody recording. The other power series of the system tell them
 * apart: while one of them is being read, a silent one holds its value; when all are silent, the
 * part is unknown, never 0 (D393).
 */
import type { DeviceHistoryQueryResult } from '@dominevo/types'
import type { ReportLine } from './device-report-read.js'

type HistoryPoint = DeviceHistoryQueryResult['series'][number]['points'][number]

const HOUR_MS = 3_600_000
const DAY_HOURS = 24
const MAX_PARTS = 6
/** A part read for less than this share of it is unknown. */
const MIN_READ_SHARE = 0.5
/** The only power series of a system: up to this many watts, its silence is a machine at rest. */
const AT_REST_W = 20

/** One power series over the window, as it was read. */
export type PowerTrace =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'read'
      readonly points: readonly HistoryPoint[]
      /** The value in force before the window. */
      readonly held: number | null
    }

export interface PowerTraces {
  readonly solar: PowerTrace
  readonly house: PowerTrace
  /** The other power series: they only prove that the system was being read. */
  readonly others: readonly PowerTrace[]
}

export interface CurvePart {
  readonly fromMs: number
  /** Mean watts. */
  readonly solarW: ReportLine
  readonly houseW: ReportLine
}

export interface CurveWindow {
  readonly fromMs: number
  readonly toMs: number
  /** The width of the tier that was read. */
  readonly bucketMs: number
}

/** Whole buckets of either tier, and no more than {@link MAX_PARTS} of them in the window. */
function partWidth(windowMs: number): number {
  const hours = windowMs / HOUR_MS
  if (hours <= MAX_PARTS) return windowMs / MAX_PARTS
  if (hours < MAX_PARTS * DAY_HOURS) return Math.ceil(hours / MAX_PARTS) * HOUR_MS
  return Math.ceil(hours / DAY_HOURS / MAX_PARTS) * DAY_HOURS * HOUR_MS
}

const pointsOf = (trace: PowerTrace): readonly HistoryPoint[] =>
  trace.kind === 'read' ? trace.points : []

const hasReading = (trace: PowerTrace): boolean =>
  trace.kind === 'read' && (trace.points.length > 0 || trace.held !== null)

/** What each bucket of the window held; a bucket nobody knows is not in the map. */
function bucketValues(
  trace: PowerTrace,
  { fromMs, toMs, bucketMs }: CurveWindow,
  isRead: (bucketMs: number, held: number) => boolean,
): ReadonlyMap<number, number> {
  const values = new Map<number, number>()
  if (trace.kind !== 'read') return values
  const byStart = new Map(trace.points.map((point) => [point.t, point] as const))
  let held = trace.held
  for (let t = fromMs; t < toMs; t += bucketMs) {
    const point = byStart.get(t)
    const value = point === undefined ? held : (point.twMean ?? point.mean)
    if (value !== null && (point !== undefined || isRead(t, value))) values.set(t, value)
    held = point?.last ?? held
  }
  return values
}

export function powerCurve(window: CurveWindow, traces: PowerTraces): readonly CurvePart[] {
  const { solar, house, others } = traces
  if (solar.kind === 'absent' && house.kind === 'absent') return []
  const all = [solar, house, ...others]
  const readAt = new Set(all.flatMap(pointsOf).map((point) => point.t))
  const alone = all.filter(hasReading).length === 1
  const isRead = (t: number, held: number): boolean =>
    alone ? Math.abs(held) <= AT_REST_W : readAt.has(t)
  const known = {
    solar: bucketValues(solar, window, isRead),
    house: bucketValues(house, window, isRead),
  }
  const width = partWidth(window.toMs - window.fromMs)
  const lineOf = (series: 'solar' | 'house', fromMs: number, toMs: number): ReportLine => {
    if (traces[series].kind === 'absent') return { kind: 'absent' }
    const values = [...known[series]].flatMap(([t, value]) =>
      t >= fromMs && t < toMs ? [value] : [],
    )
    const buckets = (toMs - fromMs) / window.bucketMs
    if (values.length === 0 || values.length < buckets * MIN_READ_SHARE) return { kind: 'unknown' }
    return { kind: 'value', value: values.reduce((sum, own) => sum + own, 0) / values.length }
  }
  const starts: number[] = []
  for (let from = window.fromMs; from < window.toMs; from += width) starts.push(from)
  return starts.map((fromMs) => {
    const toMs = Math.min(fromMs + width, window.toMs)
    return {
      fromMs,
      solarW: lineOf('solar', fromMs, toMs),
      houseW: lineOf('house', fromMs, toMs),
    }
  })
}
