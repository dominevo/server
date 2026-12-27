/**
 * Was a released image said to a recipient (planning#1678)? The mark on the rule's row names the
 * outbox row that carried it, and that row answers: waiting or sent, it was said; dead, replaced,
 * silenced or gone, it is still owed. Nothing has to take a mark back, so nothing can fail to.
 */
import { memberSummaries, type NcOutboxEntry, type NcOutboxRowState } from '../outbox.js'

export type NcSaidVerdict =
  | 'said'
  /** Said for good: the row will not change any more. */
  | 'settled'
  | 'owed'
  /** The row could not be read. */
  | 'unknown'

/** Reads one outbox row; a failed read throws. */
export type NcReadOutboxRow = (rowId: string) => Promise<NcOutboxRowState>

/** A row that ends `sent` may have been silenced: what really left has its words frozen on it. */
function hasLeft({ payload }: NcOutboxEntry): boolean {
  if (payload.replacedBy !== undefined) return false
  return (
    payload.deliveredAt !== undefined ||
    payload.renderedTitle !== undefined ||
    payload.renderedBody !== undefined ||
    payload.memberRetry?.reached === true
  )
}

export async function saidVerdict(read: NcReadOutboxRow, rowId: string): Promise<NcSaidVerdict> {
  let row: NcOutboxRowState
  try {
    row = await read(rowId)
  } catch {
    return 'unknown'
  }
  if (row.state === 'missing') return 'owed'
  // Its recipient deleted it: they had it.
  if (row.state === 'deleted') return 'settled'
  const { entry } = row
  if (entry.status === 'pending') return 'said'
  if (entry.status === 'dead') return 'owed'
  const folded = memberSummaries(entry)
  if (folded.length === 0) return hasLeft(entry) ? 'settled' : 'owed'
  // It went out inside the message of its group: that one says whether it left.
  const verdicts: NcSaidVerdict[] = []
  for (const id of folded) if (id !== rowId) verdicts.push(await saidVerdict(read, id))
  return (['settled', 'said', 'unknown'] as const).find((v) => verdicts.includes(v)) ?? 'owed'
}
