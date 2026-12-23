import type { NcEnqueueResult } from '../enqueue-result.js'

/** An enqueue answer where every one of `count` rows was queued. */
export function queuedResult(count: number): NcEnqueueResult {
  return {
    inserted: count,
    rows: Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, status: 'queued' as const })),
  }
}

/** An enqueue answer where the store refused one row. */
export function failedResult(error = 'disk full'): NcEnqueueResult {
  return { inserted: 0, rows: [{ id: 'row-0', status: 'failed', error }] }
}
