/**
 * What a consumable's level HISTORY says about the one item a summary covers:
 * the moment it reached empty, and the last time it was refilled. Pure — the
 * read itself belongs to the service.
 *
 * A level is recorded only when it moves past the series' deadband, so "empty"
 * is a stored value that ROUNDS to 0 percent (`< 0.5`), never an exact zero.
 */

/** One level sample, in percent. */
export interface NcLevelSample {
  readonly t: number
  readonly value: number
}

/** A window of samples and the value held just before it (`null` = none known). */
export interface NcLevelSeries {
  readonly samples: readonly NcLevelSample[]
  readonly before: NcLevelSample | null
}

export interface NcConsumableHistoryFacts {
  /** When the level reached empty and has stayed there; absent = the history cannot say. */
  readonly emptySince?: number
  /** The last clear rise of the level; absent = none in the history that was read. */
  readonly refilledAt?: number
}

/** A level below this rounds to 0 percent. */
export const EMPTY_BELOW_PERCENT = 0.5
/** A rise from the running low of at least this many points is a refill, not noise. */
export const REFILL_RISE_PERCENT = 20

export function isEmptyLevel(level: number): boolean {
  return level < EMPTY_BELOW_PERCENT
}

function ordered(series: NcLevelSeries): readonly NcLevelSample[] {
  const all = series.before === null ? series.samples : [series.before, ...series.samples]
  return all.toSorted((a, b) => a.t - b.t)
}

/**
 * When the trailing run of empty readings began. `undefined` when the newest
 * reading is not empty (the history disagrees with the item), and when the run
 * reaches back to the value held before the window (its start is unknown).
 */
function emptySinceOf(series: NcLevelSeries): number | undefined {
  const seq = ordered(series)
  const last = seq.at(-1)
  if (last === undefined || !isEmptyLevel(last.value)) return undefined
  let start = seq.length - 1
  while (start > 0 && isEmptyLevel(seq[start - 1]?.value ?? 100)) start -= 1
  const first = seq[start]
  if (first === undefined) return undefined
  const heldFromBefore = start === 0 && series.before !== null && first.t === series.before.t
  return heldFromBefore ? undefined : first.t
}

/** The time of the last refill in a series: a rise of {@link REFILL_RISE_PERCENT} from the running low. */
function lastRefillOf(series: NcLevelSeries): number | undefined {
  const seq = ordered(series)
  let low = seq[0]?.value
  let refill: number | undefined
  for (const sample of seq.slice(1)) {
    if (low === undefined || sample.value < low) low = sample.value
    else if (sample.value - low >= REFILL_RISE_PERCENT) {
      refill = sample.t
      low = sample.value
    }
  }
  return refill
}

/**
 * The facts of one item. `recent` is the raw window (precise to the sample);
 * `older` is the coarse rollup that reaches further back, consulted for a
 * refill only when the raw window holds none, and only before the raw window
 * began (a refill inside it that raw did not show is an artifact of the bucket).
 */
export function consumableHistoryFacts(input: {
  readonly recent: NcLevelSeries | null
  readonly older: NcLevelSeries | null
  /** Where the raw window began. */
  readonly recentFromMs: number
}): NcConsumableHistoryFacts {
  const emptySince = input.recent !== null ? emptySinceOf(input.recent) : undefined
  const fromRecent = input.recent !== null ? lastRefillOf(input.recent) : undefined
  const refilledAt =
    fromRecent ??
    (input.older !== null
      ? lastRefillOf({
          before: input.older.before,
          samples: input.older.samples.filter((sample) => sample.t < input.recentFromMs),
        })
      : undefined)
  return {
    ...(emptySince !== undefined ? { emptySince } : {}),
    ...(refilledAt !== undefined ? { refilledAt } : {}),
  }
}
