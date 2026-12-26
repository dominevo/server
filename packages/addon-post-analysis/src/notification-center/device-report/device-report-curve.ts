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
  readonly houseW: ReportLine
}

export interface PowerCurve {
  readonly parts: readonly CurvePart[]
  /** True when the pump could not be read: the house is drawn without it, and the title says so. */
  readonly omitsHeatPump: boolean
}

/** Whole buckets of either tier, and no more than {@link MAX_PARTS} of them in the window. */
function partWidth(windowMs: number): number {
  const hours = windowMs / HOUR_MS
  if (hours <= MAX_PARTS) return windowMs / MAX_PARTS
  if (hours < MAX_PARTS * DAY_HOURS) return Math.ceil(hours / MAX_PARTS) * HOUR_MS
  return Math.ceil(hours / DAY_HOURS / MAX_PARTS) * DAY_HOURS * HOUR_MS
}

/** The house and its heat pump together, where both are known. */
function together(
  house: ReadonlyMap<number, number>,
  pump: ReadonlyMap<number, number>,
): ReadonlyMap<number, number> {
  return new Map(
    [...house].flatMap(([t, value]): [number, number][] => {
      const pumped = pump.get(t)
      return pumped === undefined ? [] : [[t, value + pumped]]
    }),
  )
}

export function powerCurve(window: ReadWindow, reads: CurveReads): PowerCurve {
  const hasSolar = reads.solar.power.kind !== 'absent'
  const hasHouse = reads.house.power.kind !== 'absent'
  if (!hasSolar && !hasHouse) return { parts: [], omitsHeatPump: false }
  const width = partWidth(window.toMs - window.fromMs)
  const starts: number[] = []
  for (let from = window.fromMs; from < window.toMs; from += width) starts.push(from)
  const linesOf = (known: ReadonlyMap<number, number>): readonly ReportLine[] =>
    starts.map((fromMs) => {
      const toMs = Math.min(fromMs + width, window.toMs)
      const values = [...known].flatMap(([t, value]) => (t >= fromMs && t < toMs ? [value] : []))
      const buckets = (toMs - fromMs) / window.bucketMs
      if (values.length === 0 || values.length < buckets * MIN_READ_SHARE)
        return { kind: 'unknown' }
      return { kind: 'value', value: values.reduce((sum, own) => sum + own, 0) / values.length }
    })
  const solar = linesOf(knownPower(reads.solar, window))
  const ownHouse = knownPower(reads.house, window)
  const alone = linesOf(ownHouse)
  const whole =
    reads.heatPump === null
      ? alone
      : linesOf(together(ownHouse, knownPower(reads.heatPump, window)))
  // One series all along: a house with its pump in some parts and without in others reads as a change.
  const omitsHeatPump = whole.some(
    (line, at) => line.kind === 'unknown' && alone[at]?.kind === 'value',
  )
  const house = omitsHeatPump ? alone : whole
  return {
    omitsHeatPump,
    parts: starts.map((fromMs, at) => ({
      fromMs,
      solarW: (hasSolar ? solar[at] : undefined) ?? { kind: 'absent' },
      houseW: (hasHouse ? house[at] : undefined) ?? { kind: 'absent' },
    })),
  }
}
