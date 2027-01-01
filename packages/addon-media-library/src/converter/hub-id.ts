/**
 * The id that names this hub's own folder inside a chosen one. The settings travel in a backup, so
 * the id kept there could belong to another hub that is running now: it counts only while the data
 * folder is the one it was made in, and a mark in that folder, in no backup, names it too. The path
 * alone says little: in a container every hub has the same one.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { errMsg, type IScopedLogger } from '@dominevo/types'
import type { Places } from './settings.js'

/** Declared `never` in the manifest's `dataFolders`. */
const MARK_FOLDER = 'identity'
const MARK_FILE = 'hub-id'

/** What was stored, when it is this hub's; else a new id, and no folder to empty. */
export async function placesOfThisHub(
  stored: Places | null,
  dataDir: string,
  logger: IScopedLogger,
): Promise<Places> {
  const folder = join(dataDir, MARK_FOLDER)
  // A mark that cannot be read costs a new id, and at worst a few files of the old one.
  const mark = await readFile(join(folder, MARK_FILE), 'utf8').catch(() => null)
  if (stored !== null && stored.dataDir === dataDir && stored.hubId === mark) return stored

  const fresh: Places = { hubId: randomUUID(), dataDir, chosen: [] }
  try {
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, MARK_FILE), fresh.hubId)
  } catch (error) {
    logger.warn('the id of this hub could not be written: the next start takes another one', {
      meta: { error: errMsg(error) },
    })
  }
  return fresh
}
