/**
 * The only two ways a file is deleted for good: an administrator empties, or its days are over. The
 * age of an entry is added up pass by pass, so a clock that jumps cannot end it early.
 */
import type { BinContext } from './context.js'
import type { BinEntryRow } from './records.js'
import { Tally } from './tally.js'

export const DAY_MS = 24 * 60 * 60 * 1000

export interface PurgeResult {
  readonly removed: number
  readonly removedBytes: number
  readonly failed: number
}

/** A date that cannot be read, or lies ahead: the entry then never expires. */
const isDated = (binnedAt: number | null, now: number): boolean =>
  binnedAt !== null && binnedAt > 0 && binnedAt <= now

/** Raising the setting lengthens what is in the bin; lowering it shortens nothing already there. */
function promisedDays(entry: BinEntryRow, current: number): number | null {
  return entry.keepDays === null ? null : Math.max(entry.keepDays, current)
}

/** Whole days left of what the entry was promised; `null` when it never expires. */
export function daysLeftOf(entry: BinEntryRow, now: number, current: number): number | null {
  const promised = promisedDays(entry, current)
  if (promised === null || entry.ageMs === null || !isDated(entry.binnedAt, now)) return null
  return Math.max(0, Math.ceil((promised * DAY_MS - entry.ageMs) / DAY_MS))
}

/**
 * The entry as of this pass: the time since the last one, a day at most, and nothing for a clock that
 * went back. A process that was off only deletes later.
 */
function aged(entry: BinEntryRow, now: number, current: number): BinEntryRow {
  const kept = { ...entry, keepDays: promisedDays(entry, current) }
  if (entry.ageMs === null || entry.agedAt === null || !isDated(entry.binnedAt, now)) return kept
  const passed = Math.min(Math.max(0, now - entry.agedAt), DAY_MS)
  return { ...kept, ageMs: entry.ageMs + passed, agedAt: now }
}

/** Writes a raised setting into the entries, so that lowering it again takes nothing back. */
export async function lengthenEntries(ctx: BinContext, days: number): Promise<void> {
  for (const entry of await ctx.records.entries()) {
    const promised = promisedDays(entry, days)
    if (promised !== entry.keepDays) await ctx.records.putEntry({ ...entry, keepDays: promised })
  }
}

export async function purgeEntry(
  ctx: BinContext,
  entry: BinEntryRow,
  roots: readonly string[],
  onRemoved: (bytes: number) => void,
): Promise<PurgeResult> {
  let removed = 0
  let removedBytes = 0
  let failed = 0
  for (const file of await ctx.records.files(entry.id)) {
    // An interrupted record is settled by a later pass, never deleted through.
    if (file.state !== 'binned') continue
    const written = await ctx.deps.disk.remove({ binPath: file.binPath, roots, expected: file })
    if (!written.ok) {
      failed += 1
      ctx.deps.logger.debug('file of the bin not deleted', {
        meta: { name: file.name, refusal: written.refusal },
      })
      continue
    }
    if (written.value === 'removed') {
      removed += 1
      removedBytes += file.sizeBytes
      onRemoved(file.sizeBytes)
    }
    await ctx.records.drop(file.id)
  }
  await ctx.records.closeIfEmpty(entry.id)
  return { removed, removedBytes, failed }
}

/**
 * Delete the entries whose days are over. A setting or a date that cannot be read deletes nothing.
 * The caller holds the lock.
 */
export async function expireBin(ctx: BinContext): Promise<void> {
  const current = await ctx.deps.keepDays()
  if (!Number.isInteger(current) || current < 1) return
  const entries = await ctx.records.entries()
  if (entries.length === 0) return
  const roots = await ctx.roots()
  for (const entry of entries) {
    const next = aged(entry, ctx.deps.now(), current)
    await ctx.records.putEntry(next)
    if (daysLeftOf(next, ctx.deps.now(), current) !== 0) continue
    const tally = new Tally()
    try {
      const result = await purgeEntry(ctx, next, roots, tally.add)
      ctx.deps.logger.info('bin entry expired', { meta: { ...result } })
    } finally {
      if (tally.files > 0) {
        await ctx.history.record({
          operation: 'expire',
          userId: null,
          itemId: entry.itemId,
          title: entry.title,
          files: tally.files,
          bytes: tally.bytes,
        })
      }
    }
  }
}
