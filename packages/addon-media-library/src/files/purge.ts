/** The only two ways a file is deleted for good: an administrator empties, or its days are over. */
import type { BinContext } from './context.js'
import type { BinEntryRow } from './records.js'

export const DAY_MS = 24 * 60 * 60 * 1000

export interface PurgeResult {
  readonly removed: number
  readonly removedBytes: number
  readonly failed: number
}

/** Whole days left; `null` when the stored date cannot be read or lies ahead: it then never expires. */
export function daysLeftOf(binnedAt: number | null, now: number, keepDays: number): number | null {
  if (binnedAt === null || binnedAt <= 0 || binnedAt > now) return null
  return Math.max(0, Math.ceil((binnedAt + keepDays * DAY_MS - now) / DAY_MS))
}

export async function purgeEntry(ctx: BinContext, entry: BinEntryRow): Promise<PurgeResult> {
  const roots = await ctx.deps.roots()
  let removed = 0
  let removedBytes = 0
  let failed = 0
  for (const file of await ctx.records.files(entry.id)) {
    // An interrupted record is settled at start-up, never deleted through.
    if (file.state !== 'binned') continue
    const written = await ctx.deps.disk.remove({ binPath: file.binPath, roots, expected: file })
    if (!written.ok) {
      failed += 1
      ctx.deps.logger.debug('file of the bin not deleted', {
        meta: { name: file.name, refusal: written.refusal },
      })
      continue
    }
    await ctx.records.drop(file.id)
    if (written.value === 'removed') {
      removed += 1
      removedBytes += file.sizeBytes
    }
  }
  await ctx.records.closeIfEmpty(entry.id)
  return { removed, removedBytes, failed }
}

/** Delete the entries whose days are over. A setting or a date that cannot be read deletes nothing. */
export function expireBin(ctx: BinContext): Promise<void> {
  return ctx.locked(async () => {
    const keepDays = await ctx.deps.keepDays()
    if (!Number.isInteger(keepDays) || keepDays < 1) return
    for (const entry of await ctx.records.entries()) {
      if (daysLeftOf(entry.binnedAt, ctx.deps.now(), keepDays) !== 0) continue
      const result = await purgeEntry(ctx, entry)
      ctx.deps.logger.info('bin entry expired', { meta: { ...result } })
      if (result.removed === 0) continue
      await ctx.history.record({
        operation: 'expire',
        userId: null,
        itemId: entry.itemId,
        title: entry.title,
        files: result.removed,
        bytes: result.removedBytes,
      })
    }
  })
}
