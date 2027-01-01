/** Whether the disk of a library folder is there. An unmounted disk leaves an empty mount point. */
import { dirname, sep } from 'node:path'
import { queryAll } from '../db.js'
import { ITEMS } from '../rows.js'
import type { BinContext } from './context.js'
import type { MoveFileRow, MoveRow } from './move-records.js'

/** What a folder holds that a person would see; it throws when the folder cannot be read. */
const visibleIn = async (ctx: BinContext, folder: string): Promise<number> =>
  (await ctx.deps.relocation.list(folder)).filter((entry) => !entry.name.startsWith('.')).length

async function isCataloguedUnder(ctx: BinContext, root: string): Promise<boolean> {
  const rows = await queryAll(ctx.deps.db, ITEMS, 'id')
  return rows.some((row) => {
    const path = row['filePath']
    return typeof path === 'string' && path.startsWith(`${root}${sep}`)
  })
}

/** The folder shows nothing while the catalogue has files under it, or cannot be read. */
export async function isLibraryAbsent(ctx: BinContext, root: string): Promise<boolean> {
  try {
    if ((await visibleIn(ctx, root)) > 0) return false
  } catch {
    return true
  }
  return isCataloguedUnder(ctx, root)
}

/**
 * Nothing visible and nothing catalogued: a folder never used, or a mount point without its disk.
 * The two cannot be told apart, so the person is asked.
 */
export async function isEmptyLibrary(ctx: BinContext, root: string): Promise<boolean> {
  try {
    return (await visibleIn(ctx, root)) === 0 && !(await isCataloguedUnder(ctx, root))
  } catch {
    return false
  }
}

/**
 * `renumbered`: the disk answers with another number than at the start (a remount of a union or
 * network filesystem does), and the files of the move show it is the same one. Its copies are then
 * read again before an original goes.
 */
export type Destination = 'there' | 'renumbered' | 'absent'

/** Where the records say a file of the move is on the destination; nowhere when they say nothing. */
function claimedAt(file: MoveFileRow): readonly string[] {
  if (file.state === 'copied') return file.partPath === null ? [] : [file.partPath]
  if (file.state === 'placed' || file.state === 'done') return [file.toPath]
  return file.state === 'placing' ? [file.toPath, file.partPath ?? file.fromPath] : []
}

async function isOneOf(
  ctx: BinContext,
  paths: readonly string[],
  sizeBytes: number,
): Promise<boolean> {
  for (const path of paths) {
    if ((await ctx.deps.relocation.sizeOf(path)) === sizeBytes) return true
  }
  return false
}

/**
 * The evidence for a disk with another number: every file the records name is there with its size,
 * and at least one is. With no file to show, only a move whose originals are on the destination's
 * own disk goes on, and only while they still are.
 */
async function isSameDisk(ctx: BinContext, files: readonly MoveFileRow[]): Promise<boolean> {
  let witnesses = 0
  for (const file of files) {
    const claimed = claimedAt(file)
    if (claimed.length > 0) {
      if (!(await isOneOf(ctx, claimed, file.sizeBytes))) return false
      witnesses += 1
    } else if (file.state === 'kept' && file.partPath !== null) {
      if (await isOneOf(ctx, [file.partPath], file.sizeBytes)) witnesses += 1
    }
  }
  if (witnesses > 0) return true
  for (const file of files) {
    if (file.partPath !== null) return false
    if (!(await ctx.deps.relocation.sameDisk(file.fromPath, dirname(file.toPath)))) return false
  }
  return files.length > 0
}

/**
 * Whether the destination of a move can be written and trusted now. `copied`: a copy of this move
 * was written there, so a folder that holds nothing is not the disk it was written to.
 */
export async function destinationOf(
  ctx: BinContext,
  move: MoveRow,
  files: readonly MoveFileRow[],
  root: string,
  copied: boolean,
): Promise<Destination> {
  if (await isLibraryAbsent(ctx, root)) return 'absent'
  if (copied && (await ctx.deps.relocation.list(root)).length === 0) return 'absent'
  if (move.rootDevice === null) return 'there'
  const device = await ctx.deps.relocation.deviceOf(root)
  if (device === move.rootDevice) return 'there'
  if (device === null) return 'absent'
  const own = files.filter((file) => file.root === root)
  return (await isSameDisk(ctx, own)) ? 'renumbered' : 'absent'
}
