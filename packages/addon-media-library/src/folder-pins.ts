import { basename } from 'node:path'
import type { LibraryDb } from './db.js'
import { parseRows, queryAll } from './db.js'
import { mapPath } from './naming.js'
import type { PinnedIds } from './pins.js'
import { FOLDER_PINS, FolderPinRowSchema, type FolderPinRow } from './rows.js'

/** What a folder pin answers for a path: the ids to ask the providers for, never a name to guess. */
export type FolderPinIndex = ReadonlyMap<string, PinnedIds>

export interface FolderPinWrite {
  readonly path: string
  readonly kind: FolderPinRow['kind']
  readonly tvdbId: number | null
  readonly tmdbId: number | null
}

const trimSlash = (path: string): string => path.replace(/\/+$/, '')

/** The arr app's path as the scanner sees it: through the source's path mapping, unchanged when there is none. */
export function localPathOf(arrPath: string, pathFrom: string, pathTo: string): string {
  return trimSlash(mapPath(arrPath, pathFrom, pathTo))
}

/** Every folder pin, one entry per path; a manual pin outranks an arr one. */
export async function loadFolderPins(
  db: LibraryDb,
  onInvalid: (message: string) => void,
): Promise<FolderPinIndex> {
  const rows = parseRows(FolderPinRowSchema, await queryAll(db, FOLDER_PINS, 'path'), onInvalid)
  const ranked = rows.toSorted((a, b) =>
    a.source === b.source ? 0 : a.source === 'manual' ? 1 : -1,
  )
  const out = new Map<string, PinnedIds>()
  for (const row of ranked) {
    out.set(trimSlash(row.path), { tvdbId: row.tvdbId, tmdbId: row.tmdbId, imdbId: null })
  }
  return out
}

/**
 * The pin of a folder: the exact path first; else the one pin whose last folder name is the same, when no
 * other pin shares it (the arr app and this server may mount the library at different roots).
 */
export function pinForPath(pins: FolderPinIndex, path: string): PinnedIds | null {
  const key = trimSlash(path)
  const exact = pins.get(key)
  if (exact !== undefined) return exact
  const name = basename(key)
  if (name === '') return null
  const same = [...pins].filter(([pinned]) => basename(pinned) === name)
  return same.length === 1 && same[0] !== undefined ? same[0][1] : null
}

/** Idempotent: one row per (path, source), so a second import rewrites the same rows. */
export async function writeFolderPins(
  db: LibraryDb,
  source: FolderPinRow['source'],
  writes: readonly FolderPinWrite[],
  now: number,
): Promise<void> {
  const rows = writes
    .filter((write) => write.tvdbId !== null || write.tmdbId !== null)
    .map((write) => ({
      path: trimSlash(write.path),
      source,
      kind: write.kind,
      tvdbId: write.tvdbId,
      tmdbId: write.tmdbId,
      pinnedAt: now,
    }))
  if (rows.length > 0) await db.upsertMany(FOLDER_PINS, ['path', 'source'], rows)
}

/** An admin's "match to…" is `writeFolderPins(db, 'manual', …)`; clearing it falls back to the arr pin, if any. */
export async function clearFolderPin(
  db: LibraryDb,
  source: FolderPinRow['source'],
  path: string,
): Promise<void> {
  await db.deleteWhere(FOLDER_PINS, { where: { path: trimSlash(path), source } })
}
