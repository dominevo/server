/**
 * own-history — the delivery history a SIGNED-IN PERSON may read: only rows that reach them (a target they own, plus what `rowReaches` adds).
 *
 * The outbox has no per-target index, so the page is built by scanning the newest rows in bounded batches
 * and keeping the ones whose `targetId` is in the caller's own set. Fail-closed on ownership: an empty
 * own-target set returns nothing without touching the outbox, and a row whose target is not in the set is
 * never returned, whatever the filter says. The scan is bounded so a person with no deliveries cannot
 * make the hub page the whole outbox.
 */
import type { NcHistoryEntry } from '@dominevo/types'
import type { NcHistoryQuery } from './outbox.js'

/** The most batches one call reads; at {@link SCAN_BATCH} rows each, ~10k newest rows. */
export const OWN_HISTORY_MAX_BATCHES = 20
const SCAN_BATCH = 500

export interface OwnHistoryQuery {
  /** Each filter is a SET: a row matches when it carries any of the values; absent = no narrowing. */
  readonly ruleIds?: readonly string[]
  readonly deviceIds?: readonly number[]
  readonly statuses?: readonly NcHistoryEntry['status'][]
  /** The record kinds; not indexed in the store, so they narrow the rows of the scan. */
  readonly kinds?: readonly NcHistoryEntry['recordKind'][]
  /** Notifiers; they can only narrow the caller's own set, never add a target to it. */
  readonly targetIds?: readonly string[]
  /** Inclusive lower bound of the fire time (epoch ms), pushed to the store. */
  readonly since?: number
  /**
   * The page cursor, a COMPOUND one: the last row's `createdAt` (inclusive) with its id as `untilId`. Rows
   * of that same millisecond whose id sorts below `untilId` are still to come; without `untilId` the
   * whole millisecond is served.
   */
  readonly until?: number
  readonly untilId?: string
  /**
   * Skip the ownership filter: every person's rows. Only the caller that has proved an administrator sets
   * it (`nc.listHistory` refuses it from anyone else); a `targetIds` filter still narrows.
   */
  readonly allTargets?: boolean
  /**
   * A row addressed to a target outside the own set that still reaches the caller (an audience
   * delivery: who it means depends on the row, not on its target). Only ever ADDS a row the caller
   * may read; a `targetIds` filter still narrows.
   */
  readonly rowReaches?: (row: NcHistoryEntry) => Promise<boolean>
  readonly limit: number
}

/** The batch a scan asks for. */
export interface OwnHistoryBatch {
  readonly ruleIds?: readonly string[]
  readonly deviceIds?: readonly number[]
  readonly statuses?: readonly NcHistoryEntry['status'][]
  readonly since?: number
  readonly until?: number
  readonly limit: number
}

/** The outbox query of one batch: every indexed filter and the window go to the store, before the limit. */
export function toStoreQuery(batch: OwnHistoryBatch): NcHistoryQuery {
  return {
    ...(batch.ruleIds !== undefined ? { ruleId: batch.ruleIds } : {}),
    ...(batch.deviceIds !== undefined ? { deviceId: batch.deviceIds } : {}),
    ...(batch.statuses !== undefined ? { status: batch.statuses } : {}),
    ...(batch.since !== undefined ? { since: batch.since } : {}),
    ...(batch.until !== undefined ? { until: batch.until } : {}),
    limit: batch.limit,
  }
}

export interface OwnHistoryDeps {
  /** One newest-first batch of the history VIEW (already mapped), bounded (inclusively) by `until`. */
  readonly readBatch: (query: {
    readonly ruleIds?: readonly string[]
    readonly deviceIds?: readonly number[]
    readonly statuses?: readonly NcHistoryEntry['status'][]
    readonly since?: number
    readonly until?: number
    readonly limit: number
  }) => Promise<readonly NcHistoryEntry[]>
  /** The target ids the caller owns. */
  readonly ownTargetIds: () => Promise<readonly string[]>
}

export interface OwnHistoryPage {
  readonly entries: readonly NcHistoryEntry[]
  /**
   * The scan stopped at {@link OWN_HISTORY_MAX_BATCHES} with the page still short and older rows left
   * unread, or met more rows in one millisecond than a batch holds: "no more rows" would be a lie, so the
   * caller must say the page is incomplete.
   */
  readonly truncated: boolean
  /**
   * Set with a scan that stopped at its bound: the fire time (inclusive) the NEXT call must resume from, as
   * its `until`. The rows between the oldest one returned and here were read and matched nothing, so a
   * caller pages on this, not on its oldest held row: an empty truncated page still advances.
   */
  readonly resumeUntil?: number
}

/** The total order of the history: newest first, a shared millisecond broken by id, descending. */
function newestFirst(a: NcHistoryEntry, b: NcHistoryEntry): number {
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/** Is the row strictly after the cursor in {@link newestFirst} order? */
function pastCursor(
  row: NcHistoryEntry,
  until: number | undefined,
  untilId: string | undefined,
): boolean {
  if (until === undefined) return true
  if (row.createdAt !== until) return row.createdAt < until
  return untilId === undefined ? true : row.id < untilId
}

export async function listOwnHistory(
  deps: OwnHistoryDeps,
  query: OwnHistoryQuery,
): Promise<OwnHistoryPage> {
  const own = new Set(query.allTargets === true ? [] : await deps.ownTargetIds())
  if (query.allTargets !== true && own.size === 0 && query.rowReaches === undefined) {
    return { entries: [], truncated: false }
  }
  const out: NcHistoryEntry[] = []
  const seen = new Set<string>()
  let until = query.until
  let exhausted = false
  let lossy = false
  for (let batch = 0; batch < OWN_HISTORY_MAX_BATCHES && out.length < query.limit; batch++) {
    const read = await deps.readBatch({
      ...(query.ruleIds !== undefined ? { ruleIds: query.ruleIds } : {}),
      ...(query.deviceIds !== undefined ? { deviceIds: query.deviceIds } : {}),
      ...(query.statuses !== undefined ? { statuses: query.statuses } : {}),
      ...(query.since !== undefined ? { since: query.since } : {}),
      ...(until !== undefined ? { until } : {}),
      limit: SCAN_BATCH,
    })
    const full = read.length >= SCAN_BATCH
    const sorted = [...read].sort(newestFirst)
    // A full batch is cut at an arbitrary row, so the rows at its oldest millisecond may be only some of
    // that millisecond: drop them here and read them whole, inclusively, at the head of the next batch.
    // A batch that is ONE millisecond cannot be split: keep it and step past it.
    const edge = sorted[sorted.length - 1]?.createdAt
    const wholeMs = full && edge !== undefined && sorted.every((r) => r.createdAt === edge)
    const usable =
      full && edge !== undefined && !wholeMs ? sorted.filter((r) => r.createdAt !== edge) : sorted
    for (const row of usable) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      if (!pastCursor(row, query.until, query.untilId)) continue
      if (query.kinds !== undefined && !query.kinds.includes(row.recordKind)) continue
      if (query.targetIds !== undefined && !query.targetIds.includes(row.targetId)) continue
      if (out.length >= query.limit) continue
      const reaches =
        query.allTargets === true ||
        own.has(row.targetId) ||
        (query.rowReaches !== undefined && (await query.rowReaches(row)))
      if (reaches) out.push(row)
    }
    if (!full || edge === undefined) {
      exhausted = true
      break
    }
    if (wholeMs) lossy = true
    until = wholeMs ? edge - 1 : edge
  }
  const cut = !exhausted && out.length < query.limit
  return {
    entries: out,
    truncated: lossy || cut,
    ...(cut && until !== undefined ? { resumeUntil: until } : {}),
  }
}
