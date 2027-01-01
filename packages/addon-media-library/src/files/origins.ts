/**
 * What a folder file IS once it is no longer where its id came from. A file found in a folder takes
 * its item id from its path, so a file that was moved (or that stands in for another) keeps a record
 * here: the scan then gives it the id, the name and the numbers it had, and nothing keyed on the id
 * (marks, resume points, lists, the chosen match) notices.
 */
import { z } from 'zod'
import {
  type DbCollectionDeclaration,
  type DbWrite,
  type LibraryDb,
  parseRows,
  queryAll,
} from '../db.js'
import { seriesDirOf } from '../sidecars.js'

export const MOVED_FILES = 'media-library:moved-files'

const text = (name: string, notNull = false) => ({ name, type: 'TEXT' as const, notNull })
const int = (name: string) => ({ name, type: 'INTEGER' as const })

export const ORIGIN_DECLARATION: DbCollectionDeclaration = {
  collection: MOVED_FILES,
  primaryKey: ['path'],
  columns: [
    text('path', true),
    text('kind', true),
    text('itemId', true),
    text('seriesId'),
    text('title', true),
    int('year'),
    int('season'),
    int('episode'),
    text('replaces'),
  ],
}

export const OriginRowSchema = z.object({
  /** Where the file is now. */
  path: z.string(),
  kind: z.enum(['movie', 'episode']),
  itemId: z.string(),
  seriesId: z.string().nullable(),
  /** The name the source gave the film, or the series of an episode: what a match is looked up by. */
  title: z.string(),
  year: z.number().int().nullable(),
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  /** A file this one stands in for: the scan leaves it out while this one is there. */
  replaces: z.string().nullable(),
})
export type OriginRow = z.infer<typeof OriginRowSchema>

export interface Origins {
  /** The record of the file at a path. */
  readonly at: (path: string) => OriginRow | undefined
  /** The series a folder was moved as: what a new episode in it joins. */
  readonly seriesOf: (seriesDir: string) => OriginRow | undefined
  /** Ids held by a file that is there: another file at the id's old path must not take it. */
  readonly taken: ReadonlySet<string>
  /** Files another one stands in for. */
  readonly replaced: ReadonlySet<string>
}

export const NO_ORIGINS: Origins = {
  at: () => undefined,
  seriesOf: () => undefined,
  taken: new Set(),
  replaced: new Set(),
}

export async function loadOrigins(
  db: LibraryDb,
  isThere: (path: string) => Promise<boolean>,
  invalid: (message: string) => void,
): Promise<Origins> {
  const rows = parseRows(OriginRowSchema, await queryAll(db, MOVED_FILES, 'path'), invalid)
  if (rows.length === 0) return NO_ORIGINS
  const byPath = new Map(rows.map((row) => [row.path, row]))
  const byDir = new Map(
    rows.flatMap((row) => (row.seriesId === null ? [] : [[seriesDirOf(row.path), row] as const])),
  )
  const present: OriginRow[] = []
  for (const row of rows) if (await isThere(row.path)) present.push(row)
  return {
    at: (path) => byPath.get(path),
    seriesOf: (dir) => byDir.get(dir),
    taken: new Set(present.map((row) => row.itemId)),
    replaced: new Set(present.flatMap((row) => row.replaces ?? [])),
  }
}

/** The records of files that are now at `rows[].path`, forgetting those of the paths they left. */
export function originWrites(rows: readonly OriginRow[], left: readonly string[]): DbWrite[] {
  const writes: DbWrite[] = []
  if (left.length > 0) {
    writes.push({
      op: 'deleteWhere',
      collection: MOVED_FILES,
      filter: { whereIn: { path: [...left] } },
    })
  }
  if (rows.length > 0) {
    writes.push({ op: 'upsertMany', collection: MOVED_FILES, conflict: ['path'], rows })
  }
  return writes
}
