/**
 * The account of an operation on the disk: the log line, the audit record, the history row and, for a
 * move to the bin, the scan. Written for what was done even when the operation then threw.
 */
import type { MediaFileOperation } from '@dominevo/types'
import type { BinContext } from './context.js'
import type { Tally } from './tally.js'

export interface Account {
  readonly operation: Extract<MediaFileOperation, 'bin' | 'restore' | 'use-folder' | 'move'>
  readonly userId: string
  readonly itemId: string
  readonly title: string
  readonly done: Tally
  /** `null`: the operation threw before it could say. */
  readonly refused: number | null
  /** Files of a move that stayed, or stayed also; the history says how many. */
  readonly kept?: number
  readonly meta: Readonly<Record<string, unknown>>
}

const MESSAGES = {
  bin: 'files moved to the bin',
  restore: 'files restored from the bin',
  'use-folder': 'another folder used for a title',
  move: 'files moved to another folder',
}
const ACTIONS = {
  bin: 'files-bin',
  restore: 'files-restore',
  'use-folder': 'files-use-folder',
  move: 'files-move',
} as const

export async function account(ctx: BinContext, entry: Account): Promise<void> {
  const { operation, userId, itemId, title, done, refused } = entry
  const { files, bytes } = done
  const { kept = 0 } = entry
  // First, and it cannot fail: the catalogue must follow the disk.
  if (operation !== 'restore' && files + kept > 0) ctx.deps.rescan()
  ctx.deps.logger.info(MESSAGES[operation], {
    tags: { itemId },
    meta: { files, bytes, refused, completed: refused !== null, ...entry.meta },
  })
  await ctx.deps.audit.record({
    action: ACTIONS[operation],
    actorUserId: userId,
    subject: { kind: 'item', id: itemId },
    outcome: refused === null ? 'failed' : files > 0 ? 'ok' : 'skipped',
    detail: { files, bytes, refused: refused ?? 0 },
  })
  if (files + kept > 0) {
    await ctx.history.record({ operation, userId, itemId, title, files, bytes, kept })
  }
}
