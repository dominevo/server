/**
 * Which hours of a power series are known, and whether a window was recorded well enough to be
 * compared with another (planning#1629).
 *
 * The history keeps a gauge only when it changes, and a sensor that answers nothing leaves no row
 * either: a silence is a value that held, or a dead sensor. Another part of the system being read
 * proves nothing about this one. The proof a part has is its own: a reading of its gauge, its own
 * energy counter moving, or what it says right now (`device-report-proof.ts`). Past that proof a
 * value stands for a short time, longer when the last thing the part said is that it was at rest.
 * A counter that grew by more than rest explains takes all of that back (`device-report-rest.ts`).
 * Anything else is unknown, never 0 (D393).
 */
import type { DeviceHistoryQueryResult } from '@dominevo/types'
import { movesPastRest } from './device-report-rest.js'

type HistoryPoint = DeviceHistoryQueryResult['series'][number]['points'][number]

const HOUR_MS = 3_600_000
/** A part that draws or gives power moves by more than its recorder's 50 W within this long. */
const HOLDS_MS = HOUR_MS
/** A part at rest may say nothing for this long, as a flat counter may (`counterDayTotal`). */
const RESTS_MS = 24 * HOUR_MS
/** A counter with no gauge beside it: a small load moves its last digit this often at least. */
const COUNTER_SILENCE_MS = 2 * HOUR_MS
/**
 * An inverter falls asleep without a last word: its last row may be up to a deadband above rest.
 * Waking up, its first row is then up to a deadband higher, and a little more within the bucket:
 * {@link RISES_UNDER_W} leaves room for both.
 */
const DOZES_UNDER_W = 100
/** Under the recorder's deadband (50 W) a last value may stand for 0: the drop was not written. */
const REST_UNDER_W = 50
/**
 * The sun leaves rest slowly: a first row that got higher than this was not preceded by a night.
 * Read off `max`: the value held at the start of a bucket counts in its `min`, so after a rest the
 * `min` is the rest itself.
 */
const RISES_UNDER_W = 200
/**
 * The same for a row of an hour: in its first hour a clear sun reaches about 15 % of what it gives
 * at its highest. Coming back at noon it is well above.
 */
const RISES_UNDER_SHARE = 0.2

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
  /** Whether the sun is down at the site at a moment; absent = the hub does not know where it is. */
  readonly isDark?: (t: number) => boolean
}

/** What is known of a part's power from after the window. */
export interface PowerProof {
  /** The value recorded at this moment is the one the part still reports now; null = not proven. */
  readonly sinceMs: number | null
  /** The first row after the window, when a later window was read. */
  readonly next: HistoryPoint | null
}

export const NO_PROOF: PowerProof = { sinceMs: null, next: null }

export interface CounterMove {
  readonly t: number
  readonly delta: number
}

/** One energy counter of a part. */
export interface CounterRead {
  readonly key: string
  readonly kind: 'read' | 'failed' | 'cut'
  /** When it was last read before the window; null = never. */
  readonly beforeMs: number | null
  /** The buckets in which it moved, and by how much. */
  readonly moves: readonly CounterMove[]
  /** The last digit it shows. */
  readonly stepKwh: number
  /** Its last value up to the end of the window, and the row that wrote it. */
  readonly last: { readonly value: number; readonly t: number } | null
}

/** A part of the system: its gauge, and the counters of the same meter. */
export interface PartReads {
  readonly name: string
  readonly kind: PartKind
  readonly power: PowerTrace
  readonly counters: readonly CounterRead[]
  readonly proof: PowerProof
}

/** Whether a first row after a rest is a sun that rose, and not one that came back. */
function hasRisen(row: HistoryPoint, points: readonly HistoryPoint[], bucketMs: number): boolean {
  const highest = Math.max(row.max, ...points.map((point) => point.max))
  const limit =
    bucketMs < HOUR_MS ? RISES_UNDER_W : Math.max(RISES_UNDER_W, highest * RISES_UNDER_SHARE)
  return row.max <= limit
}

/**
 * The mean watts of every bucket that is known. A sun at rest is known once its next row shows that
 * it rose from rest. At the end of the window, where no row follows, it is 0 once the sun is down
 * at the site: an inverter that sleeps says nothing at all.
 */
export function knownPower(
  { kind, power, counters, proof }: PartReads,
  window: ReadWindow,
): ReadonlyMap<number, number> {
  const { fromMs, toMs, bucketMs, isDark } = window
  const known = new Map<number, number>()
  if (power.kind !== 'read') return known
  const { points } = power
  const readings = new Map(points.map((point) => [point.t, point] as const))
  const moves = new Set(counters.flatMap((counter) => counter.moves.map(({ t }) => t)))
  const pastRest = movesPastRest({ power, counters }, window)
  let held = power.held
  let provenMs = held?.t ?? Number.NEGATIVE_INFINITY
  /** Buckets of a sun at rest that wait for its next row. */
  let resting = new Map<number, number>()
  /** Where the silence began, and where its last move past rest ended, when it had one. */
  let silentSinceMs = fromMs
  let refutedMs: number | null = null
  const settleRest = (row: HistoryPoint): void => {
    if (hasRisen(row, points, bucketMs)) for (const [at, own] of resting) known.set(at, own)
    resting = new Map()
  }
  for (let t = fromMs; t < toMs; t += bucketMs) {
    const reading = readings.get(t)
    if (pastRest.has(t)) {
      for (let at = silentSinceMs; at < t; at += bucketMs) known.delete(at)
      resting = new Map()
      refutedMs = t + bucketMs
    }
    if (moves.has(t) || reading !== undefined) provenMs = t + bucketMs
    if (reading !== undefined) {
      const mean = reading.twMean ?? reading.mean
      settleRest(reading)
      if (mean !== null) known.set(t, mean)
      if (reading.last !== null) held = { value: reading.last, t: t + bucketMs }
      silentSinceMs = t + bucketMs
      refutedMs = null
      continue
    }
    if (held === null || refutedMs !== null) continue
    if (proof.sinceMs !== null && t >= proof.sinceMs) {
      known.set(t, held.value)
      continue
    }
    if (t >= held.t + RESTS_MS) continue
    const isAtRest = Math.abs(held.value) < REST_UNDER_W
    if (t < provenMs + HOLDS_MS || (kind === 'machine' && isAtRest)) known.set(t, held.value)
    else if (kind === 'sun' && isAtRest) resting.set(t, held.value)
    else if (kind === 'sun' && isDark !== undefined && held.value < DOZES_UNDER_W)
      resting.set(t, isDark(t) ? 0 : held.value)
  }
  if (proof.next !== null) settleRest(proof.next)
  if (kind !== 'sun' || isDark === undefined || held === null) return known
  const silentMs = refutedMs ?? silentSinceMs
  for (let t = silentMs; t < Math.min(toMs, held.t + RESTS_MS); t += bucketMs)
    if (!known.has(t) && isDark(t)) known.set(t, 0)
  return known
}

const hoursText = (ms: number): string => `${String(Math.round((ms / HOUR_MS) * 10) / 10)} h`

/** The longest time none of these counters moved, from the last reading before the window. */
function longestSilence(counters: readonly CounterRead[], window: ReadWindow): number {
  const moves = counters.flatMap((own) => own.moves.map(({ t }) => t)).toSorted((a, b) => a - b)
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
    const missing = buckets - knownPower(part, window).size
    if (missing > 0)
      return `the power of ${part.name} is not known for ${hoursText(missing * window.bucketMs)}`
  }
  return null
}
