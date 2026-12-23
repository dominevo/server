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

function sortedByTime(samples: readonly NcLevelSample[]): readonly NcLevelSample[] {
  return samples.toSorted((a, b) => a.t - b.t)
}

/** A series with the value held before its window, as one list of samples. */
function withBefore(series: NcLevelSeries): readonly NcLevelSample[] {
  return series.before === null ? series.samples : [series.before, ...series.samples]
}

/**
 * When the trailing run of empty readings began. `undefined` when the newest
 * reading is not empty (the history disagrees with the item), and when the run
 * starts at the first reading anyone knows: whatever came before that reading
 * was purged or never recorded, so the level may have been empty for longer.
 * A run is dated only when an earlier reading proves the level was not empty.
 */
function emptySinceOf(seq: readonly NcLevelSample[]): number | undefined {
  const last = seq.at(-1)
  if (last === undefined || !isEmptyLevel(last.value)) return undefined
  let start = seq.length - 1
  while (start > 0 && isEmptyLevel(seq[start - 1]?.value ?? 100)) start -= 1
  if (start === 0) return undefined
  return seq[start]?.t
}

/** The time of the last refill in a sequence: a rise of {@link REFILL_RISE_PERCENT} from the running low. */
function lastRefillOf(seq: readonly NcLevelSample[]): number | undefined {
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
 * Where the raw window PROVABLY begins. Raw points are purged past their
 * retention (a week by default, configurable per cluster and per device), and
 * a raw read of a longer window simply answers what is left — nothing says
 * that it was cut. Two things prove coverage: a value held before the window
 * (the series reaches back past it), or the first sample actually returned.
 * Without either, raw proves nothing and the rollup is used up to `nowMs`.
 */
function rawCoverageStart(input: ConsumableHistoryInput): number {
  const { recent } = input
  if (recent === null) return input.nowMs
  if (recent.before !== null) return input.recentFromMs
  const first = sortedByTime(recent.samples)[0]
  return first !== undefined ? first.t : input.nowMs
}

interface ConsumableHistoryInput {
  /** The raw read of the window: precise to the sample, but only as far back as raw is kept. */
  readonly recent: NcLevelSeries | null
  /** The coarse rollup that reaches further back. */
  readonly older: NcLevelSeries | null
  /** Where the raw window was ASKED to begin. */
  readonly recentFromMs: number
  readonly nowMs: number
}

/**
 * The facts of one item, read over ONE sequence with no gap: the rollup up to
 * where raw provably begins, then the raw samples. A rollup bucket that starts
 * at or after that point overlaps raw and only restates it, so it is left out
 * (a refill seen only there is an artifact of the bucket); a bucket before it
 * covers the days raw no longer holds, and a refill there is real.
 */
export function consumableHistoryFacts(input: ConsumableHistoryInput): NcConsumableHistoryFacts {
  const coverageStart = rawCoverageStart(input)
  const olderPart =
    input.older === null
      ? []
      : withBefore({
          before: input.older.before,
          samples: input.older.samples.filter((sample) => sample.t < coverageStart),
        })
  const recentPart = input.recent === null ? [] : withBefore(input.recent)
  const seq = sortedByTime([...olderPart, ...recentPart])
  const emptySince = emptySinceOf(seq)
  const refilledAt = lastRefillOf(seq)
  return {
    ...(emptySince !== undefined ? { emptySince } : {}),
    ...(refilledAt !== undefined ? { refilledAt } : {}),
  }
}
