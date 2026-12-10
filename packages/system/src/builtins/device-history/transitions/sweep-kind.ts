/**
 * The one sweep of a ledger kind the retention pass owns (D1022, D1159): delete every
 * row older than `cutoff` (a row AT the cutoff is kept), in day-wide slices from the
 * oldest row, yielding between them. Answers the rows deleted.
 */
import type { RecordKindHandle } from '@dominevo/types'
import { DAY_MS } from '../time/bucket-time.js'

export async function sweepKindBefore<T>(
  handle: RecordKindHandle<T>,
  cutoff: number,
  yieldNow: () => Promise<void>,
): Promise<number> {
  const oldest = await handle.query({ desc: false, limit: 1 })
  const first = oldest.records[0]?.at
  if (first === undefined || first === null || first >= cutoff) return 0
  let deleted = 0
  for (let lo = first; lo < cutoff; lo += DAY_MS) {
    deleted += await handle.deleteWhere({
      atBefore: Math.min(lo + DAY_MS, cutoff),
    })
    await yieldNow()
  }
  return deleted
}
