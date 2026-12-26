/**
 * The power of a report's window, cut into a few parts with the mean of each (planning#1629). Which
 * hours are known is `device-report-coverage.ts`'s to say; a part that is known for less than half
 * of it is unknown, never 0 (D393).
 */
import { knownPower, type PartReads, type ReadWindow } from './device-report-coverage.js'
import type { ReportLine } from './device-report-read.js'

const HOUR_MS = 3_600_000
const DAY_HOURS = 24
const MAX_PARTS = 6
/** A part read for less than this share of it is unknown. */
const MIN_READ_SHARE = 0.5

export interface CurveReads {
  readonly solar: PartReads
  /** The house without its heat pump, as the system reports it. */
  readonly house: PartReads
  /** Null = the system has no heat pump. */
  readonly heatPump: PartReads | null
}

export interface CurvePart {
  readonly fromMs: number
  /** Mean watts. */
  readonly solarW: ReportLine
  /** The heat pump included, as in the total of the house. */
  readonly houseW: ReportLine
}

/** Whole buckets of either tier, and no more than {@link MAX_PARTS} of them in the window. */
function partWidth(windowMs: number): number {
  const hours = windowMs / HOUR_MS
  if (hours <= MAX_PARTS) return windowMs / MAX_PARTS
  if (hours < MAX_PARTS * DAY_HOURS) return Math.ceil(hours / MAX_PARTS) * HOUR_MS
  return Math.ceil(hours / DAY_HOURS / MAX_PARTS) * DAY_HOURS * HOUR_MS
}

/** The house and its heat pump together, where both are known. */
function wholeHouse(
  { house, heatPump }: CurveReads,
  window: ReadWindow,
): ReadonlyMap<number, number> {
  const own = knownPower(house, window)
  if (heatPump === null) return own
  const pump = knownPower(heatPump, window)
  return new Map(
    [...own].flatMap(([t, value]): [number, number][] => {
      const pumped = pump.get(t)
      return pumped === undefined ? [] : [[t, value + pumped]]
    }),
  )
}

export function powerCurve(window: ReadWindow, reads: CurveReads): readonly CurvePart[] {
  const hasSolar = reads.solar.power.kind !== 'absent'
  const hasHouse = reads.house.power.kind !== 'absent'
  if (!hasSolar && !hasHouse) return []
  const solar = knownPower(reads.solar, window)
  const house = wholeHouse(reads, window)
  const width = partWidth(window.toMs - window.fromMs)
  const lineOf = (known: ReadonlyMap<number, number>, fromMs: number, toMs: number): ReportLine => {
    const values = [...known].flatMap(([t, value]) => (t >= fromMs && t < toMs ? [value] : []))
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
      solarW: hasSolar ? lineOf(solar, fromMs, toMs) : { kind: 'absent' },
      houseW: hasHouse ? lineOf(house, fromMs, toMs) : { kind: 'absent' },
    }
  })
}
