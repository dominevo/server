/**
 * Write a status only when it actually changed.
 *
 * A converge runs on a timer, and every write rewrites the row AND moves
 * `lastChangedAt` — which is the only thing telling an operator WHEN a block
 * last did something. Rewriting it every tick would make it read as "just now",
 * forever.
 */
import type { CoreBlock } from '@dominevo/types'
import type { BlockStoreView } from './block-supervisor.js'

export async function reportBlockStatus(
  store: BlockStoreView,
  blockId: string,
  status: CoreBlock['status'],
  error?: string,
): Promise<void> {
  const current = store.get(blockId)
  if (current !== null && current.status === status && current.lastError === error) return
  await store.setStatus(blockId, status, error)
}
