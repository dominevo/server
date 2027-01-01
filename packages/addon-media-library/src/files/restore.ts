/** Putting files of the bin back, and settling what a stop of the process interrupted. */
import { dirname, join } from 'node:path'
import type { MediaFileOutcome } from '@dominevo/types'
import { restoreCatalogue } from './catalogue.js'
import type { BinContext } from './context.js'
import { BIN_DIR, presenceOf } from './disk.js'
import type { BinEntryRow, BinFileRow } from './records.js'

export interface RestoreResult {
  readonly restored: number
  readonly bytes: number
  readonly results: readonly MediaFileOutcome[]
}

export async function restoreEntry(
  ctx: BinContext,
  entry: BinEntryRow,
  onRestored: (bytes: number) => void,
): Promise<RestoreResult> {
  const files = (await ctx.records.files(entry.id)).filter((file) => file.state === 'binned')
  const roots = await ctx.roots()
  const results: MediaFileOutcome[] = []
  const back: BinFileRow[] = []
  const held = await ctx.moving()
  const moving = [
    entry.itemId,
    ...entry.snapshot.items.flatMap((item) => [item.id, item.parentId ?? item.id]),
  ].some((id) => held.has(id))
  for (const file of files) {
    let refusal: MediaFileOutcome['refusal'] = moving ? 'moving' : 'scanning'
    if (!moving && !ctx.deps.isScanning()) {
      await ctx.records.put({ ...file, state: 'restoring' })
      const written = await ctx.deps.disk.putBack({
        binPath: file.binPath,
        toPath: file.fromPath,
        roots,
        expected: file,
      })
      refusal = written.ok ? null : written.refusal
      if (written.ok) {
        back.push(file)
        onRestored(file.sizeBytes)
      } else await ctx.records.put(file)
    }
    results.push({ id: file.id, name: file.name, refusal })
  }
  await finishRestore(ctx, entry, back)
  await pruneBin(ctx, back, roots)
  return {
    restored: back.length,
    bytes: back.reduce((sum, file) => sum + file.sizeBytes, 0),
    results,
  }
}

/** The folders of the entry that a restore left empty, up to the bin itself. */
async function pruneBin(
  ctx: BinContext,
  back: readonly BinFileRow[],
  roots: readonly string[],
): Promise<void> {
  const stops = [...roots, ...roots.map((root) => join(root, BIN_DIR))]
  for (const folder of new Set(back.map((file) => dirname(file.binPath)))) {
    await ctx.deps.relocation.prune(folder, stops)
  }
}

/** The catalogue first, then the records: a stop between the two is settled by a later pass. */
async function finishRestore(
  ctx: BinContext,
  entry: BinEntryRow,
  back: readonly BinFileRow[],
): Promise<void> {
  const videos = new Set(back.filter((file) => file.isVideo).map((file) => file.cataloguePath))
  await restoreCatalogue(ctx.deps.db, entry.snapshot, videos)
  for (const file of back) await ctx.records.drop(file.id)
  await ctx.records.closeIfEmpty(entry.id)
}

/**
 * Run at start-up and before every expiry pass, under the lock: put every interrupted record in
 * agreement with the disk. It deletes
 * and renames nothing; a file the disk does not answer for keeps its record as it is.
 */
export async function recoverBin(ctx: BinContext): Promise<void> {
  const interrupted = (await ctx.records.files()).filter((file) => file.state !== 'binned')
  if (interrupted.length === 0) return
  const entries = new Map((await ctx.records.entries()).map((entry) => [entry.id, entry]))
  const count = { binned: 0, restored: 0, notMoved: 0, unknown: 0 }
  for (const file of interrupted) {
    const inBin = await presenceOf(file.binPath)
    if (inBin === 'yes') {
      await ctx.records.put({ ...file, state: 'binned' })
      count.binned += 1
      continue
    }
    const inPlace = await presenceOf(file.fromPath)
    const entry = entries.get(file.entryId)
    if (inBin !== 'no' || inPlace !== 'yes' || entry === undefined) {
      count.unknown += 1
    } else if (file.state === 'moving') {
      await ctx.records.drop(file.id)
      await ctx.records.closeIfEmpty(file.entryId)
      count.notMoved += 1
    } else {
      await finishRestore(ctx, entry, [file])
      count.restored += 1
    }
  }
  ctx.deps.logger.info('interrupted bin operations settled', { meta: count })
}
