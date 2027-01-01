/** Whether the disk of a library folder is there. An unmounted disk leaves an empty mount point. */
import { sep } from 'node:path'
import { queryAll } from '../db.js'
import { ITEMS } from '../rows.js'
import type { BinContext } from './context.js'

/** The folder holds nothing at all while the catalogue has files under it, or cannot be read. */
export async function isLibraryAbsent(ctx: BinContext, root: string): Promise<boolean> {
  try {
    if ((await ctx.deps.relocation.list(root)).length > 0) return false
  } catch {
    return true
  }
  const rows = await queryAll(ctx.deps.db, ITEMS, 'id')
  return rows.some((row) => {
    const path = row['filePath']
    return typeof path === 'string' && path.startsWith(`${root}${sep}`)
  })
}
