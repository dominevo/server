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
  /** Fire-time upper bound (inclusive), epoch ms: the cursor for the next page is the last row's `createdAt - 1`. */
  readonly until?: number
  readonly limit: number
}

export interface OwnHistoryDeps {
  /** One newest-first batch of the history VIEW (already mapped), bounded by `until`. */
  readonly readBatch: (query: {
    readonly ruleId?: string
    readonly deviceId?: number
    readonly status?: NcHistoryEntry['status']
    readonly until?: number
    readonly limit: number
  }) => Promise<readonly NcHistoryEntry[]>
  /** The target ids the caller owns. */
  readonly ownTargetIds: () => Promise<readonly string[]>
}

export async function listOwnHistory(
  deps: OwnHistoryDeps,
  query: OwnHistoryQuery,
): Promise<readonly NcHistoryEntry[]> {
  const own = new Set(await deps.ownTargetIds())
  if (own.size === 0) return []
  const out: NcHistoryEntry[] = []
  let until = query.until
  for (let batch = 0; batch < OWN_HISTORY_MAX_BATCHES && out.length < query.limit; batch++) {
    const rows = await deps.readBatch({
      ...(query.ruleId !== undefined ? { ruleId: query.ruleId } : {}),
      ...(query.deviceId !== undefined ? { deviceId: query.deviceId } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(until !== undefined ? { until } : {}),
      limit: SCAN_BATCH,
    })
    for (const row of rows) {
      if (own.has(row.targetId) && out.length < query.limit) out.push(row)
    }
    if (rows.length < SCAN_BATCH) break
    const oldest = rows[rows.length - 1]
    if (oldest === undefined) break
    until = oldest.createdAt - 1
  }
  return out
}
