/**
 * own-history — the delivery history a SIGNED-IN PERSON may read: only rows addressed to a target they own.
 *
 * The outbox has no per-target index, so the page is built by scanning the newest rows in bounded batches
 * and keeping the ones whose `targetId` is in the caller's own set. Fail-closed on ownership: an empty
 * own-target set returns nothing without touching the outbox, and a row whose target is not in the set is
 * never returned, whatever the filter says. The scan is bounded so a person with no deliveries cannot
 * make the hub page the whole outbox.
 */
import type { NcHistoryEntry } from '@dominevo/types'

/** The most batches one call reads; at {@link SCAN_BATCH} rows each, ~10k newest rows. */
export const OWN_HISTORY_MAX_BATCHES = 20
const SCAN_BATCH = 500

export interface OwnHistoryQuery {
  readonly ruleId?: string
  readonly deviceId?: number
  readonly status?: NcHistoryEntry['status']
  /** The record kind; not indexed in the store, so it narrows the rows of the scan. */
  readonly kind?: NcHistoryEntry['recordKind']
  /** One notifier; it can only narrow the caller's own set, never add a target to it. */
  readonly targetId?: string
  /** Inclusive lower bound of the fire time (epoch ms), pushed to the store. */
  readonly since?: number
  /**
   * The page cursor, a COMPOUND one: the last row's `createdAt` (inclusive) with its id as `untilId`. Rows
   * of that same millisecond whose id sorts below `untilId` are still to come; without `untilId` the
   * whole millisecond is served.
   */
  readonly until?: number
  readonly untilId?: string
  readonly limit: number
}

export interface OwnHistoryDeps {
  /** One newest-first batch of the history VIEW (already mapped), bounded (inclusively) by `until`. */
  readonly readBatch: (query: {
    readonly ruleId?: string
    readonly deviceId?: number
    readonly status?: NcHistoryEntry['status']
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
  const own = new Set(await deps.ownTargetIds())
  if (own.size === 0) return { entries: [], truncated: false }
  const out: NcHistoryEntry[] = []
  const seen = new Set<string>()
  let until = query.until
  let exhausted = false
  let lossy = false
  for (let batch = 0; batch < OWN_HISTORY_MAX_BATCHES && out.length < query.limit; batch++) {
    const read = await deps.readBatch({
      ...(query.ruleId !== undefined ? { ruleId: query.ruleId } : {}),
      ...(query.deviceId !== undefined ? { deviceId: query.deviceId } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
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
      if (query.kind !== undefined && row.recordKind !== query.kind) continue
      if (query.targetId !== undefined && row.targetId !== query.targetId) continue
      if (own.has(row.targetId) && out.length < query.limit) out.push(row)
    }
    if (!full || edge === undefined) {
      exhausted = true
      break
    }
    if (wholeMs) lossy = true
    until = wholeMs ? edge - 1 : edge
  }
  return { entries: out, truncated: lossy || (!exhausted && out.length < query.limit) }
}
