/**
 * The library looks for files at new paths: the item rows, the probe rows, the folder pins and the
 * records of the moved files change together, in one transaction, so no reading of the library sees
 * half of it. Nothing keyed on an item id is touched.
 */
import { join, relative } from 'node:path'
import { type DbWrite, type LibraryDb, parseRows, queryAll, queryAllIn } from '../db.js'
import {
  FILES,
  FileRowSchema,
  FOLDER_PINS,
  FolderPinRowSchema,
  ITEMS,
  type ItemRow,
  SEASON_COVERS,
  SeasonCoverRowSchema,
} from '../rows.js'
import type { FileVersion, OriginRow } from './origins.js'
import { supersede } from './replaced.js'

export interface Repoint {
  /** The title's item rows as they should be followed. */
  readonly rows: readonly ItemRow[]
  /** Old video path to new. */
  readonly paths: ReadonlyMap<string, string>
  /** Other old paths to new: pictures the catalogue names. */
  readonly files: ReadonlyMap<string, string>
  /** Old folders of the title to the new one: what a folder pin names. */
  readonly folders: ReadonlyMap<string, string>
  /** Records to write, one per moved file. */
  readonly origins: readonly OriginRow[]
  /** The old paths are left behind for good (a move), or stay on disk (another folder is used). */
  readonly leaving: boolean
  /** The files at the old paths as the caller sees them: they go before the probe rows. */
  readonly versions?: ReadonlyMap<string, FileVersion>
  /** Other writes that belong to the same change. */
  readonly extra?: readonly DbWrite[]
}

const LOCAL = 'local:'

const pictureAt = (source: string | null, moved: ReadonlyMap<string, string>): string | null => {
  if (source === null || !source.startsWith(LOCAL)) return source
  const now = moved.get(source.slice(LOCAL.length))
  return now === undefined ? source : `${LOCAL}${now}`
}

function itemAt(
  row: ItemRow,
  paths: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
) {
  const all = new Map([...paths, ...files])
  return {
    ...row,
    filePath: row.filePath === null ? null : (paths.get(row.filePath) ?? row.filePath),
    posterSource: pictureAt(row.posterSource, all),
    fanartSource: pictureAt(row.fanartSource, all),
    seasonPosters:
      row.seasonPosters == null
        ? row.seasonPosters
        : Object.fromEntries(
            Object.entries(row.seasonPosters).map(([season, source]) => [
              season,
              pictureAt(source, all) ?? source,
            ]),
          ),
  }
}

/** Where a pinned path is now: a moved file, or a path at or under a moved folder. */
function pinnedAt(
  path: string,
  paths: ReadonlyMap<string, string>,
  folders: ReadonlyMap<string, string>,
): string | undefined {
  const file = paths.get(path)
  if (file !== undefined) return file
  for (const [from, to] of folders) {
    if (path === from) return to
    // A movie pin under the folder whose file is not moving stays where it is.
    if (path.startsWith(`${from}/`) && !/\.[A-Za-z0-9]{2,5}$/.test(path)) {
      return join(to, relative(from, path))
    }
  }
  return undefined
}

export async function repoint(
  db: LibraryDb,
  change: Repoint,
  invalid: (message: string) => void,
): Promise<void> {
  const writes: DbWrite[] = []
  const rows = change.rows.map((row) => itemAt(row, change.paths, change.files))
  if (rows.length > 0) {
    writes.push({ op: 'upsertMany', collection: ITEMS, conflict: ['id'], rows })
  }
  const probed = parseRows(
    FileRowSchema,
    await queryAllIn(db, FILES, 'path', 'path', change.paths.keys()),
    invalid,
  )
  if (change.leaving) {
    if (probed.length > 0) {
      const at = probed.map((row) => ({ ...row, path: change.paths.get(row.path) ?? row.path }))
      writes.push({
        op: 'deleteWhere',
        collection: FILES,
        filter: { whereIn: { path: probed.map((row) => row.path) } },
      })
      writes.push({ op: 'upsertMany', collection: FILES, conflict: ['path'], rows: at })
    }
  }
  const pins = parseRows(FolderPinRowSchema, await queryAll(db, FOLDER_PINS, 'path'), invalid)
  const followed = pins.flatMap((pin) => {
    const now = pinnedAt(pin.path, change.paths, change.folders)
    return now === undefined || now === pin.path ? [] : [{ pin, now }]
  })
  if (followed.length > 0) {
    // Both steps name rows by (path, source): a pin of another source at the same path stays.
    if (change.leaving) {
      for (const { pin } of followed) {
        writes.push({
          op: 'deleteWhere',
          collection: FOLDER_PINS,
          filter: { where: { path: pin.path, source: pin.source } },
        })
      }
    }
    writes.push({
      op: 'upsertMany',
      collection: FOLDER_PINS,
      conflict: ['path', 'source'],
      rows: followed.map(({ pin, now }) => ({ ...pin, path: now })),
    })
  }
  // A picture an administrator chose from the title's folder moved with it.
  const moved = new Map([...change.paths, ...change.files])
  const covers = parseRows(
    SeasonCoverRowSchema,
    await queryAllIn(
      db,
      SEASON_COVERS,
      'itemId',
      'itemId',
      rows.map((row) => row.id),
    ),
    invalid,
  ).flatMap((cover) => {
    const source = pictureAt(cover.source, moved)
    return source === null || source === cover.source ? [] : [{ ...cover, source }]
  })
  if (covers.length > 0) {
    writes.push({
      op: 'upsertMany',
      collection: SEASON_COVERS,
      conflict: ['itemId', 'season'],
      rows: covers,
    })
  }
  const from = new Map([...change.paths].map(([old, now]) => [now, old] as const))
  const versions = new Map<string, FileVersion>([
    ...probed.map((row) => [row.path, row] as const),
    ...(change.versions ?? []),
  ])
  writes.push(...(await supersede(db, change.origins, from, versions, change.leaving, invalid)))
  writes.push(...(change.extra ?? []))
  if (writes.length > 0) await db.transact(writes)
}
