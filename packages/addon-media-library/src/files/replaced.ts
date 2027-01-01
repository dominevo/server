/**
 * Every write of what a record leaves out of the scan (`replaces`). They all go through `writes`,
 * so no path the library uses is ever left out.
 */
import { type DbWrite, type LibraryDb, parseRows, queryAll, queryAllIn } from '../db.js'
import { ITEMS } from '../rows.js'
import {
  type FileVersion,
  MOVED_FILES,
  type OriginRow,
  OriginRowSchema,
  type Replaced,
} from './origins.js'

const readOrigins = async (
  db: LibraryDb,
  invalid: (message: string) => void,
): Promise<ReadonlyMap<string, OriginRow>> =>
  new Map(
    parseRows(OriginRowSchema, await queryAll(db, MOVED_FILES, 'path'), invalid).map(
      (row) => [row.path, row] as const,
    ),
  )

interface RecordChange {
  /** Records to write; each takes the place of the one at its path. */
  readonly changed: readonly OriginRow[]
  /** Paths whose record goes. */
  readonly removed?: ReadonlySet<string>
  /** Paths the library uses once this is written, whatever the item rows still say. */
  readonly used: ReadonlySet<string>
  /** Paths the item rows still name and are about to leave. */
  readonly vacated?: ReadonlySet<string>
}

/**
 * The one place `replaces` is written: whatever the change, no path the library uses is left in any
 * record's list.
 */
async function writes(
  db: LibraryDb,
  records: ReadonlyMap<string, OriginRow>,
  { changed, removed = new Set(), used, vacated = new Set() }: RecordChange,
): Promise<DbWrite[]> {
  const next = new Map([...records].filter(([path]) => !removed.has(path)))
  for (const row of changed) next.set(row.path, row)
  const listed = [...next.values()].flatMap((row) => row.replaces.map((entry) => entry.path))
  const held = await queryAllIn(db, ITEMS, 'id', 'filePath', new Set(listed))
  const inUse = new Set(used)
  for (const row of held) {
    const path = row['filePath']
    if (typeof path === 'string' && !vacated.has(path)) inUse.add(path)
  }
  const touched = new Set(changed.map((row) => row.path))
  const rows = [...next.values()].flatMap((row) => {
    const replaces = row.replaces.filter((entry) => !inUse.has(entry.path))
    const differs = replaces.length !== row.replaces.length
    return differs || touched.has(row.path) ? [{ ...row, replaces }] : []
  })
  return [
    ...(removed.size === 0
      ? []
      : [
          {
            op: 'deleteWhere' as const,
            collection: MOVED_FILES,
            filter: { whereIn: { path: [...removed] } },
          },
        ]),
    ...(rows.length === 0
      ? []
      : [{ op: 'upsertMany' as const, collection: MOVED_FILES, conflict: ['path'], rows }]),
  ]
}

/** Each path once, the last entry for it winning. */
const onePerPath = (entries: readonly Replaced[]): Replaced[] => [
  ...new Map(entries.map((entry) => [entry.path, entry])).values(),
]

/**
 * The writes that make `rows[].path` the files in use, each coming from the path `from` names. A new
 * record stands in for the file it came from (when its version is known) and for everything that one
 * and the record already at the new place stood in for. `leaving` forgets the records of the old
 * paths.
 */
export async function supersede(
  db: LibraryDb,
  rows: readonly OriginRow[],
  from: ReadonlyMap<string, string>,
  versions: ReadonlyMap<string, FileVersion>,
  leaving: boolean,
  invalid: (message: string) => void,
): Promise<DbWrite[]> {
  if (rows.length === 0) return []
  const records = await readOrigins(db, invalid)
  const left = (source: string): Replaced[] => {
    const version = versions.get(source)
    return [
      ...(records.get(source)?.replaces ?? []),
      ...(version === undefined
        ? []
        : [{ path: source, sizeBytes: version.sizeBytes, mtimeMs: version.mtimeMs }]),
    ]
  }
  const changed = rows.map((row) => {
    const source = from.get(row.path)
    return {
      ...row,
      replaces: onePerPath([
        ...(records.get(row.path)?.replaces ?? []),
        ...(source === undefined ? [] : left(source)),
      ]),
    }
  })
  const vacated = new Set(from.values())
  return writes(db, records, {
    changed,
    ...(leaving ? { removed: vacated } : {}),
    used: new Set(rows.map((row) => row.path)),
    vacated,
  })
}

/** `path` is gone from the disk: nothing leaves it out any more, so a file that arrives there shows. */
export async function forgetReplaced(
  db: LibraryDb,
  path: string,
  invalid: (message: string) => void,
): Promise<void> {
  const records = await readOrigins(db, invalid)
  const change = await writes(db, records, { changed: [], used: new Set([path]) })
  if (change.length > 0) await db.transact(change)
}

/**
 * The file at `record.path` stays the one in use; `copy` is left on disk and out of the catalogue.
 * Nothing is left out when the library already looks at the copy.
 */
export async function hideCopy(
  db: LibraryDb,
  record: OriginRow,
  copy: Replaced,
  invalid: (message: string) => void,
): Promise<void> {
  if ((await db.query(ITEMS, { where: { filePath: copy.path }, limit: 1 })).length > 0) return
  const records = await readOrigins(db, invalid)
  const known = records.get(record.path) ?? record
  const change = await writes(db, records, {
    changed: [{ ...known, replaces: onePerPath([...known.replaces, copy]) }],
    used: new Set([record.path]),
  })
  if (change.length > 0) await db.transact(change)
}
