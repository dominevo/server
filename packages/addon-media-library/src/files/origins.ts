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
    { name: 'replaces', type: 'JSON' },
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
  /**
   * Every path this file stands in for: the scan leaves them out while this one is there. No path
   * the library uses is ever in any record's list (`supersede` keeps that).
   */
  replaces: z.array(z.string()).catch([]),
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
    replaced: new Set(present.flatMap((row) => row.replaces)),
  }
}

const readOrigins = async (
  db: LibraryDb,
  invalid: (message: string) => void,
): Promise<ReadonlyMap<string, OriginRow>> =>
  new Map(
    parseRows(OriginRowSchema, await queryAll(db, MOVED_FILES, 'path'), invalid).map(
      (row) => [row.path, row] as const,
    ),
  )

const writeOrigins = (rows: readonly OriginRow[]): DbWrite[] =>
  rows.length === 0 ? [] : [{ op: 'upsertMany', collection: MOVED_FILES, conflict: ['path'], rows }]

/**
 * The writes that make `rows[].path` the files in use, each coming from the path `from` names. A new
 * record stands in for the path it came from and for everything that one and the record already at
 * the new place stood in for; no record goes on leaving out a path that is in use again. `leaving`
 * forgets the records of the old paths.
 */
export async function supersede(
  db: LibraryDb,
  rows: readonly OriginRow[],
  from: ReadonlyMap<string, string>,
  leaving: boolean,
  invalid: (message: string) => void,
): Promise<DbWrite[]> {
  if (rows.length === 0) return []
  const records = await readOrigins(db, invalid)
  const used = new Set(rows.map((row) => row.path))
  const unused = (paths: readonly string[]): string[] => [
    ...new Set(paths.filter((path) => !used.has(path))),
  ]
  const now = rows.map((row) => {
    const source = from.get(row.path)
    return {
      ...row,
      replaces: unused([
        ...(records.get(row.path)?.replaces ?? []),
        ...(source === undefined ? [] : [...(records.get(source)?.replaces ?? []), source]),
      ]),
    }
  })
  const left = leaving ? new Set(from.values()) : new Set<string>()
  const others = [...records.values()].flatMap((record) => {
    if (used.has(record.path) || left.has(record.path)) return []
    const replaces = unused(record.replaces)
    return replaces.length === record.replaces.length ? [] : [{ ...record, replaces }]
  })
  return [
    ...(left.size === 0
      ? []
      : [
          {
            op: 'deleteWhere' as const,
            collection: MOVED_FILES,
            filter: { whereIn: { path: [...left] } },
          },
        ]),
    ...writeOrigins([...now, ...others]),
  ]
}

/** `path` is gone from the disk: nothing leaves it out any more, so a file that arrives there shows. */
export async function forgetReplaced(
  db: LibraryDb,
  path: string,
  invalid: (message: string) => void,
): Promise<void> {
  const rows = [...(await readOrigins(db, invalid)).values()].flatMap((record) =>
    record.replaces.includes(path)
      ? [{ ...record, replaces: record.replaces.filter((other) => other !== path) }]
      : [],
  )
  if (rows.length > 0) await db.transact(writeOrigins(rows))
}

/** The file at `record.path` stays the one in use; `copy` is left on disk and out of the catalogue. */
export async function hideCopy(
  db: LibraryDb,
  record: OriginRow,
  copy: string,
  invalid: (message: string) => void,
): Promise<void> {
  const known = (await readOrigins(db, invalid)).get(record.path)
  const replaces = [...new Set([...(known?.replaces ?? []), copy])]
  await db.transact(writeOrigins([{ ...(known ?? record), replaces }]))
}
