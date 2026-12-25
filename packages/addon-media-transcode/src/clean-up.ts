import { lstat, readdir, rm, rmdir, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import { isSegmentFile } from './segment-store.js'
import { ownFolderIn } from './settings.js'

const SESSION_FOLDER = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** The addon's own folder in its own data folder: computed, never read from anywhere. */
export async function emptyDataFolder(dir: string, logger: IScopedLogger): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true })
  } catch (error) {
    logger.warn('the temporary films of the last run could not be deleted', {
      meta: { dir, error: errMsg(error) },
    })
  }
}

/** Why `dir` is not a folder only this addon wrote in, or the session folders and files it holds. */
async function contentsOf(
  dir: string,
): Promise<
  { readonly notOurs: string } | { readonly folders: string[]; readonly files: string[] }
> {
  for (const part of [dirname(dir), dir])
    if (!(await lstat(part)).isDirectory()) return { notOurs: 'not a folder, or a link to one' }
  const folders: string[] = []
  const files: string[] = []
  for (const session of await readdir(dir, { withFileTypes: true })) {
    if (!session.isDirectory() || !SESSION_FOLDER.test(session.name))
      return { notOurs: `it holds "${session.name}"` }
    const folder = join(dir, session.name)
    folders.push(folder)
    for (const file of await readdir(folder, { withFileTypes: true })) {
      if (!file.isFile() || !isSegmentFile(file.name))
        return { notOurs: `it holds "${session.name}/${file.name}"` }
      files.push(join(folder, file.name))
    }
  }
  return { folders, files }
}

/**
 * Delete what the last run left in a folder somebody chose. `chosen` may come from the store, so it
 * is trusted for nothing: the path is built here, everything in it must be of the shape this addon
 * writes, and only that is deleted, file by file. There is no recursive delete to go wrong.
 *
 * `false`: files may still be there, and the next start should try again.
 */
export async function emptyChosenFolder(
  chosen: string,
  hubId: string,
  logger: IScopedLogger,
): Promise<boolean> {
  const dir = ownFolderIn(chosen, hubId)
  const leftAlone = (why: string): true => {
    logger.warn('a folder for temporary films was left alone: it is not only ours', {
      meta: { dir: dir ?? chosen, why },
    })
    return true
  }
  if (dir === null) return leftAlone('not a full path')
  try {
    const found = await contentsOf(dir)
    if ('notOurs' in found) return leftAlone(found.notOurs)
    for (const file of found.files) await unlink(file)
    for (const folder of [...found.folders, dir]) await rmdir(folder)
    return true
  } catch (error) {
    if (isMissing(error)) return true
    logger.warn('the temporary films of the last run could not be deleted', {
      meta: { dir, error: errMsg(error) },
    })
    return false
  }
}
