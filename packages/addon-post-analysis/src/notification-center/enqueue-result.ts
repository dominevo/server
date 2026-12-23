/**
 * What `NcOutbox.enqueue` answers (planning#1505): one entry per input, so a producer can tell a
 * row that was queued from one that was already there and from one the store REFUSED. A failed
 * write is not a duplicate — the producer that marks its window generated on a failure loses the
 * digest and logs that it was delivered.
 */
export type NcEnqueueRowStatus = 'queued' | 'duplicate' | 'failed'

export interface NcEnqueueRowResult {
  readonly id: string
  readonly status: NcEnqueueRowStatus
  /** Only on `failed`: the store's own message. */
  readonly error?: string
}

export interface NcEnqueueResult {
  /** Rows queued by THIS call (a write that landed after a reported failure counts). */
  readonly inserted: number
  readonly rows: readonly NcEnqueueRowResult[]
}

/** The ids whose write failed, with the store's message; empty = the whole batch was kept. */
export function failedRows(result: NcEnqueueResult): readonly NcEnqueueRowResult[] {
  return result.rows.filter((row) => row.status === 'failed')
}
