/** The partial copies of a move that is over, and the folders it made. */
import type { BinContext } from './context.js'
import { destinationOf, type Destination } from './destination.js'
import { presenceOf } from './disk.js'
import type { MoveFileRow, MoveRecords, MoveRow } from './move-records.js'

/** The folders this move made, deepest first; one that holds anything stays. */
export async function removeMade(ctx: BinContext, move: MoveRow): Promise<void> {
  for (const folder of move.made.toSorted((a, b) => b.length - a.length)) {
    await ctx.deps.relocation.removeEmpty(folder)
  }
}

/** A partial copy goes only while the file it was made from is still what was copied. */
export async function dropPartOf(
  ctx: BinContext,
  move: MoveRow,
  file: MoveFileRow,
  roots: readonly string[],
): Promise<void> {
  if (file.partPath === null) return
  if (!(await ctx.deps.relocation.unchanged(file.fromPath, roots, file)).ok) return
  try {
    await ctx.deps.relocation.dropPart(file.partPath, move.id, roots)
  } catch (error) {
    ctx.deps.logger.warn('a partial copy could not be removed', { tags: { itemId: move.itemId } })
    ctx.deps.logger.debug('a partial copy could not be removed', {
      tags: { itemId: move.itemId },
      meta: { error: error instanceof Error ? error.message : String(error) },
    })
  }
}

/**
 * Removes every partial copy that may go, and the record of each file with none left. A copy that
 * stays keeps its record, and a later pass tries again.
 */
export async function clearParts(
  ctx: BinContext,
  records: MoveRecords,
  move: MoveRow,
): Promise<void> {
  const roots = await ctx.deps.roots()
  const files = await records.files(move.id)
  const destinations = new Map<string, Destination>()
  for (const file of files) {
    if (destinations.has(file.root)) continue
    const copied = files.some((other) => other.partPath !== null && other.state !== 'planned')
    destinations.set(
      file.root,
      roots.includes(file.root)
        ? await destinationOf(ctx, move, files, file.root, copied)
        : 'absent',
    )
  }
  for (const file of files) {
    if (file.state !== 'done' && file.partPath !== null) {
      if (destinations.get(file.root) === 'absent') continue
      if ((await presenceOf(file.partPath)) !== 'no') {
        await dropPartOf(ctx, move, file, roots)
        if ((await presenceOf(file.partPath)) !== 'no') continue
      }
    }
    await records.dropFile(file.id)
  }
  await removeMade(ctx, move)
}
