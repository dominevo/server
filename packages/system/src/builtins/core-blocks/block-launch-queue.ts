/**
 * In what order a pass of the supervisor starts the blocks, and how it went (planning#1686).
 *
 * A link between two devices does nothing until its block runs, so after a hub start the untouched
 * links (`isUntouchedLink`) go first, several at a time. Every other block follows one after another, by name.
 */

/**
 * How many links are compiled and spawned at a time. It bounds the compiles, the file
 * writes and the forks, not what follows: a child that was forked connects in its own time, outside
 * its lane. The number is the one the addon runners use at boot (D171), not a measured one.
 */
export const LINK_LAUNCH_LANES = 8

/** Runs `work` over `items` in order, at most `lanes` at a time. `work` owns its failures. */
export async function inLanes<T>(
  items: readonly T[],
  lanes: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = items.values()
  const lane = async (): Promise<void> => {
    // One iterator shared by every lane: each takes the next item nobody took.
    for (const item of queue) await work(item)
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, lanes), items.length) }, lane))
}

/** How one launch ended: `dropped` is a block that was no longer wanted when its turn came. */
export type LaunchOutcome = 'spawned' | 'failed' | 'dropped'

export interface LaunchRecord {
  readonly link: boolean
  readonly outcome: LaunchOutcome
  /** When it ended, from the start of the queue. */
  readonly endedMs: number
}

export interface LaunchSummary {
  /** Blocks whose process was started. */
  readonly count: number
  readonly links: number
  readonly others: number
  readonly failed: number
  readonly dropped: number
  /** From the start of the queue to the first, the middle and the last process. `null`: none started. */
  readonly firstMs: number | null
  readonly p50Ms: number | null
  readonly lastMs: number | null
}

export function summarizeLaunches(records: readonly LaunchRecord[]): LaunchSummary {
  const spawned = records.filter((r) => r.outcome === 'spawned')
  const times = spawned.map((r) => r.endedMs).toSorted((a, b) => a - b)
  const links = spawned.filter((r) => r.link).length
  return {
    count: spawned.length,
    links,
    others: spawned.length - links,
    failed: records.filter((r) => r.outcome === 'failed').length,
    dropped: records.filter((r) => r.outcome === 'dropped').length,
    firstMs: times[0] ?? null,
    p50Ms: times[Math.floor((times.length - 1) / 2)] ?? null,
    lastMs: times.at(-1) ?? null,
  }
}
