/**
 * Which hours of a power series are known, and whether a window was recorded well enough to be
 * compared with another (planning#1629).
 *
 * The history keeps a gauge only when it changes, and a sensor that answers nothing leaves no row
 * either: a silence is a value that held, or a dead sensor. Another part of the system being read
 * proves nothing about this one. The only proof a part has is its own: a reading of its gauge, or
 * its own energy counter moving. Past that proof a value stands for a short time, longer when the
 * last thing the part said is that it was at rest. Anything else is unknown, never 0 (D393).
 */
import type { DeviceHistoryQueryResult } from '@dominevo/types'

type HistoryPoint = DeviceHistoryQueryResult['series'][number]['points'][number]

const HOUR_MS = 3_600_000
/** A part that draws or gives power moves by more than its recorder's 50 W within this long. */
const HOLDS_MS = HOUR_MS
/** A part at rest may say nothing for this long, as a flat counter may (`counterDayTotal`). */
const RESTS_MS = 24 * HOUR_MS
/** A counter with no gauge beside it: a small load moves its last digit this often at least. */
const COUNTER_SILENCE_MS = 2 * HOUR_MS
/** Under the recorder's deadband (50 W) a last value may stand for 0: the drop was not written. */
const REST_UNDER_W = 50
/** The sun leaves rest slowly: a first reading above this was not preceded by a night. */
const RISES_UNDER_W = 150

/** How a part of the system behaves when it is silent. */
export type PartKind =
  /** At rest every night, and leaves it slowly. */
  | 'sun'
  /** At rest for hours, and leaves it at once: a heat pump, a battery, the grid. */
  | 'machine'
  /** Never at rest. */
  | 'load'

/** One power series over the window, as it was read. */
export type PowerTrace =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'read'
      readonly points: readonly HistoryPoint[]
      /** The value in force before the window, and when it was read. */
      readonly held: { readonly value: number; readonly t: number } | null
    }

/** The closed window that was read, in buckets of its tier. */
export interface ReadWindow {
  readonly fromMs: number
  readonly toMs: number
  readonly bucketMs: number
}

/** One energy counter of a part. */
export interface CounterRead {
  readonly key: string
  readonly kind: 'read' | 'failed' | 'cut'
  /** When it was last read before the window; null = never. */
  readonly beforeMs: number | null
  /** The buckets in which it moved. */
  readonly moves: readonly number[]
}

/** A part of the system: its gauge, and the counters of the same meter. */
export interface PartReads {
  readonly name: string
  readonly kind: PartKind
  readonly power: PowerTrace
  readonly counters: readonly CounterRead[]
}

/**
 * The mean watts of every bucket that is known. A sun at rest is known once its next reading shows
 * that it rose from rest; `untilSunrise` is for a window that ends before that reading: the last
 * thing the sun said was 0.
 */
export function knownPower(
  { kind, power, counters }: PartReads,
  { fromMs, toMs, bucketMs }: ReadWindow,
  untilSunrise = false,
): ReadonlyMap<number, number> {
  const known = new Map<number, number>()
  if (power.kind !== 'read') return known
  const readings = new Map(power.points.map((point) => [point.t, point] as const))
  const moves = new Set(counters.flatMap((counter) => counter.moves))
  let held = power.held
  let provenMs = held?.t ?? Number.NEGATIVE_INFINITY
  /** Buckets of a sun at rest that wait for its next reading. */
  let resting = new Map<number, number>()
  for (let t = fromMs; t < toMs; t += bucketMs) {
    const reading = readings.get(t)
    const value = reading === undefined ? held?.value : (reading.twMean ?? reading.mean)
    if (moves.has(t) || reading !== undefined) provenMs = t + bucketMs
    if (reading !== undefined) {
      if (reading.min <= RISES_UNDER_W) for (const [at, own] of resting) known.set(at, own)
      resting = new Map()
      if (value !== undefined && value !== null) known.set(t, value)
      if (reading.last !== null) held = { value: reading.last, t: t + bucketMs }
      continue
    }
    if (held === null || value === undefined || value === null || t >= held.t + RESTS_MS) continue
    const isAtRest = Math.abs(held.value) < REST_UNDER_W
    if (t < provenMs + HOLDS_MS || (kind === 'machine' && isAtRest)) known.set(t, value)
    else if (kind === 'sun' && isAtRest) resting.set(t, value)
  }
  if (untilSunrise) for (const [at, own] of resting) known.set(at, own)
  return known
}

const hoursText = (ms: number): string => `${String(Math.round((ms / HOUR_MS) * 10) / 10)} h`

/** The longest time none of these counters moved, from the last reading before the window. */
function longestSilence(counters: readonly CounterRead[], window: ReadWindow): number {
  const moves = counters.flatMap((own) => own.moves).toSorted((a, b) => a - b)
  let since = Math.max(...counters.map((own) => own.beforeMs ?? window.fromMs))
  let longest = 0
  for (const at of [...moves, window.toMs]) {
    longest = Math.max(longest, at - since)
    since = Math.max(since, at + window.bucketMs)
  }
  return longest
}

/**
 * Why the totals of these parts cover only a part of the window, or null when they cover it all:
 * a total over fewer hours is smaller for that reason alone, and is compared with nothing.
 */
export function uncoveredReason(parts: readonly PartReads[], window: ReadWindow): string | null {
  for (const part of parts) {
    for (const { key, kind, beforeMs } of part.counters) {
      if (kind === 'failed') return `${key} could not be read`
      if (kind === 'cut') return `${key} was read in part`
      if (beforeMs === null) return `${key} has no value from before the window`
    }
    if (part.counters.length === 0) continue
    if (part.power.kind === 'unknown') return `the power of ${part.name} could not be read`
    if (part.power.kind === 'absent') {
      const silence = longestSilence(part.counters, window)
      if (silence > COUNTER_SILENCE_MS)
        return `the counters of ${part.name} did not move for ${hoursText(silence)}`
      continue
    }
    const buckets = (window.toMs - window.fromMs) / window.bucketMs
    const missing = buckets - knownPower(part, window, true).size
    if (missing > 0)
      return `the power of ${part.name} is not known for ${hoursText(missing * window.bucketMs)}`
  }
  return null
}
