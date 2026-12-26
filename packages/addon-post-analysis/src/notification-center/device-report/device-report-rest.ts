/**
 * Which moves of an energy counter a part at rest cannot have made (planning#1629). A sensor that
 * falls silent leaves its last watts in force, and when those are near 0 the part looks at rest. Its
 * lifetime counter says otherwise: it grew, all along or at once when the part was heard again.
 */
import type { CounterRead, PartReads, ReadWindow } from './device-report-coverage.js'

/** At or above this a last value is no rest: what the counter adds to it is not judged. */
const RESTS_UNDER_W = 100
/** The recorder's deadband: a part at rest may draw this much more than its last row says. */
const DEADBAND_W = 50
/**
 * A counter that stood longer than this was not fed by a small load all that time: a small load
 * moves its last digit sooner.
 */
const CREEPS_MS = 2 * 3_600_000
/** The rows are what the polls saw: between two of them a part may have drawn more. */
const UNSEEN_SHARE = 2
/** What a part may have drawn before the window, between its counter's last row and its power's. */
const UNREAD_W = 10_000

const kwh = (watts: number, ms: number): number => (watts * ms) / 3_600_000_000

/** What the time before the window explains of the first move in it. */
function explainedBefore(
  { beforeMs }: CounterRead,
  held: { readonly value: number; readonly t: number },
  { fromMs, bucketMs }: ReadWindow,
): number {
  if (beforeMs === null) return Number.POSITIVE_INFINITY
  const silentMs = fromMs - Math.max(beforeMs, held.t)
  const rest = kwh(Math.abs(held.value) + DEADBAND_W, Math.min(silentMs, CREEPS_MS))
  // A load that went off just before the window may still be on its way to the counter.
  const isRecent = held.t >= beforeMs && fromMs - held.t < CREEPS_MS
  return rest + (isRecent ? kwh(UNREAD_W, held.t - beforeMs + bucketMs) : 0)
}

function pastRestOf(
  counter: CounterRead,
  power: Extract<PartReads['power'], { kind: 'read' }>,
  window: ReadWindow,
): readonly number[] {
  const { fromMs, toMs, bucketMs } = window
  const readings = new Map(power.points.map((point) => [point.t, point] as const))
  const deltas = new Map(counter.moves.map(({ t, delta }) => [t, delta] as const))
  /** Two readings of a counter are each rounded to its step, and a bucket is not cut at a poll. */
  const slack = counter.stepKwh + kwh(RESTS_UNDER_W, bucketMs)
  const past: number[] = []
  let held = power.held?.value ?? null
  let explained =
    power.held === null ? Number.POSITIVE_INFINITY : explainedBefore(counter, power.held, window)
  let creptMs = 0
  let excess = 0
  for (let t = fromMs; t < toMs; t += bucketMs) {
    const reading = readings.get(t)
    if (reading !== undefined) {
      const highest = Math.max(Math.abs(reading.min), Math.abs(reading.max))
      explained += kwh(highest * UNSEEN_SHARE + DEADBAND_W, bucketMs)
      held = reading.last ?? held
    } else if (held === null || Math.abs(held) >= RESTS_UNDER_W) {
      explained = Number.POSITIVE_INFINITY
    } else if (creptMs < CREEPS_MS) {
      explained += kwh(Math.abs(held) + DEADBAND_W, bucketMs)
      creptMs += bucketMs
    }
    const delta = deltas.get(t)
    if (delta === undefined) continue
    // Summed over the moves: a coarse counter takes many small steps while a load runs.
    excess = Math.max(0, excess + delta - explained)
    if (excess > slack) {
      past.push(t)
      excess = 0
    }
    explained = 0
    creptMs = 0
  }
  return past
}

/** The buckets in which a counter of the part grew by more than its rest since the last move explains. */
export function movesPastRest(
  { power, counters }: Pick<PartReads, 'power' | 'counters'>,
  window: ReadWindow,
): ReadonlySet<number> {
  if (power.kind !== 'read') return new Set()
  return new Set(counters.flatMap((counter) => pastRestOf(counter, power, window)))
}
