/**
 * What a folder file IS once it is no longer where its id came from. A file found in a folder takes
 * its item id from its path, so a file that was moved (or that stands in for another) keeps a record
 * here: the scan then gives it the id, the name and the numbers it had, and nothing keyed on the id
 * (marks, resume points, lists, the chosen match) notices.
 */
import { z } from 'zod'
import { type DbCollectionDeclaration, type LibraryDb, parseRows, queryAll } from '../db.js'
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
    { name: 'replaces', type: 'JSON' },
  ],
}

/** The size and time of one file: what tells it from another put at its path later. */
export interface FileVersion {
  readonly sizeBytes: number
  readonly mtimeMs: number
}

const ReplacedSchema = z.object({
  path: z.string(),
  sizeBytes: z.number().int(),
  mtimeMs: z.number().int(),
})
export type Replaced = z.infer<typeof ReplacedSchema>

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
  /**
   * Every file this one stands in for: the scan leaves it out while this one is there and it is
   * still that file. No path the library uses is ever in any record's list (`replaced.ts` keeps that).
   */
  replaces: z.array(ReplacedSchema).catch([]),
})
export type OriginRow = z.infer<typeof OriginRowSchema>

export interface Origins {
  /** The record of the file at a path. */
  readonly at: (path: string) => OriginRow | undefined
  /** The series a folder was moved as: what a new episode in it joins. */
  readonly seriesOf: (seriesDir: string) => OriginRow | undefined
  /** Ids held by a file that is there: another file at the id's old path must not take it. */
  readonly taken: ReadonlySet<string>
  /** Paths of the files another one stands in for, as they are now. */
  readonly replaced: ReadonlySet<string>
}

export const NO_ORIGINS: Origins = {
  at: () => undefined,
  seriesOf: () => undefined,
  taken: new Set(),
  replaced: new Set(),
}

/** A file that cannot be looked at stays left out: there is nothing of it to show. */
async function replacedNow(
  present: readonly OriginRow[],
  statOf: StatOf,
): Promise<ReadonlySet<string>> {
  const out = new Set<string>()
  for (const entry of present.flatMap((row) => row.replaces)) {
    const now = await statOf(entry.path)
    if (now === null || (now.size === entry.sizeBytes && now.mtimeMs === entry.mtimeMs)) {
      out.add(entry.path)
    }
  }
  return out
}

type StatOf = (path: string) => Promise<{ readonly size: number; readonly mtimeMs: number } | null>

export async function loadOrigins(
  db: LibraryDb,
  statOf: StatOf,
  invalid: (message: string) => void,
): Promise<Origins> {
  const rows = parseRows(OriginRowSchema, await queryAll(db, MOVED_FILES, 'path'), invalid)
  if (rows.length === 0) return NO_ORIGINS
  const byPath = new Map(rows.map((row) => [row.path, row]))
  const byDir = new Map(
    rows.flatMap((row) => (row.seriesId === null ? [] : [[seriesDirOf(row.path), row] as const])),
  )
  const present: OriginRow[] = []
  for (const row of rows) if ((await statOf(row.path)) !== null) present.push(row)
  return {
    at: (path) => byPath.get(path),
    seriesOf: (dir) => byDir.get(dir),
    taken: new Set(present.map((row) => row.itemId)),
    replaced: await replacedNow(present, statOf),
  }
}
