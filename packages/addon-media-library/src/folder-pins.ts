import { basename } from 'node:path'
import { z } from 'zod'
import type { LibraryDb } from './db.js'
import { parseRows, queryAll } from './db.js'
import { mapPath } from './naming.js'
import type { PinnedIds } from './pins.js'
import { FOLDER_PINS, FolderPinRowSchema, type FolderPinRow } from './rows.js'

export type FolderPinKind = FolderPinRow['kind']

/** The ids a pinned folder answers, and what it was pinned as: a series pin never settles a movie file. */
export interface FolderPinEntry {
  readonly kind: FolderPinKind
  readonly ids: PinnedIds
  /** Written by an admin's identify (not imported from the arr app); absent reads as not manual. */
  readonly manual?: boolean
}

/** The pins of every folder, by exact path and by last folder name (the fallback when the roots differ). */
export interface FolderPinIndex {
  readonly byPath: ReadonlyMap<string, FolderPinEntry>
  readonly byName: ReadonlyMap<string, readonly { path: string; entry: FolderPinEntry }[]>
}

export const EMPTY_FOLDER_PINS: FolderPinIndex = {
  byPath: new Map(),
  byName: new Map(),
}

export interface FolderPinWrite {
  readonly path: string
  readonly kind: FolderPinKind
  readonly tvdbId: number | null
  readonly tmdbId: number | null
}

/** A movie pin's path ends in a file name with an extension; a folder name does not. */
const MEDIA_FILE = /\.[A-Za-z0-9]{2,5}$/

/** True when the path names a file (ends in an extension) rather than a folder. */
export const isMediaFilePath = (path: string): boolean => MEDIA_FILE.test(path)

/** Why a manual pin was not written. */
export const PinRefusalReasonSchema = z.enum(['movie-pin-needs-file'])
export type PinRefusalReason = z.infer<typeof PinRefusalReasonSchema>

export interface PinMatchResult {
  readonly path: string
  readonly pinned: boolean
  readonly reason: PinRefusalReason | null
}

/** Write an admin's manual pin; a movie pin on a folder is refused, because it would never apply. */
export async function pinMatch(
  db: LibraryDb,
  write: FolderPinWrite,
  now: number,
): Promise<PinMatchResult> {
  if (write.kind === 'movie' && !isMediaFilePath(write.path)) {
    return { path: write.path, pinned: false, reason: 'movie-pin-needs-file' }
  }
  await writeFolderPins(db, 'manual', [write], now)
  return { path: write.path, pinned: true, reason: null }
}

const trimSlash = (path: string): string => path.replace(/\/+$/, '')

/** The arr app's path as the scanner sees it: through the source's path mapping, unchanged when there is none. */
export function localPathOf(arrPath: string, pathFrom: string, pathTo: string): string {
  return trimSlash(mapPath(arrPath, pathFrom, pathTo))
}

/** Index pins by path and by last folder name. */
export function buildFolderPinIndex(pins: ReadonlyMap<string, FolderPinEntry>): FolderPinIndex {
  const byName = new Map<string, { path: string; entry: FolderPinEntry }[]>()
  for (const [path, entry] of pins) {
    const name = basename(path)
    if (name === '') continue
    const list = byName.get(name)
    if (list === undefined) byName.set(name, [{ path, entry }])
    else list.push({ path, entry })
  }
  return { byPath: pins, byName }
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
  const out = new Map<string, FolderPinEntry>()
  for (const row of ranked) {
    // A movie pin written before pins were keyed on the file names a folder: it would settle every movie in it.
    if (row.kind === 'movie' && !isMediaFilePath(row.path)) {
      onInvalid(
        `movie pin ignored at ${row.path}: a movie pin must name the media file, not a folder`,
      )
      continue
    }
    out.set(trimSlash(row.path), {
      kind: row.kind,
      ids: { tvdbId: row.tvdbId, tmdbId: row.tmdbId, imdbId: null },
      manual: row.source === 'manual',
    })
  }
  return buildFolderPinIndex(out)
}

/**
 * The pin of a folder, of this `kind` only: the exact path first; else the one pin whose last folder name is
 * the same, when no other pin shares it (the arr app and this server may mount the library at different
 * roots). A name two pins share settles nothing and is reported to `onAmbiguous`.
 */
export function pinEntryForPath(
  pins: FolderPinIndex,
  path: string,
  kind: FolderPinKind,
  onAmbiguous?: (name: string, candidates: number) => void,
): FolderPinEntry | null {
  const key = trimSlash(path)
  const exact = pins.byPath.get(key)
  if (exact !== undefined) return exact.kind === kind ? exact : null
  const name = basename(key)
  const same = (pins.byName.get(name) ?? []).filter((candidate) => candidate.entry.kind === kind)
  if (same.length > 1) onAmbiguous?.(name, same.length)
  return same.length === 1 && same[0] !== undefined ? same[0].entry : null
}

/** The ids of {@link pinEntryForPath}. */
export function pinForPath(
  pins: FolderPinIndex,
  path: string,
  kind: FolderPinKind,
  onAmbiguous?: (name: string, candidates: number) => void,
): PinnedIds | null {
  return pinEntryForPath(pins, path, kind, onAmbiguous)?.ids ?? null
}

/**
 * Settle `pins` (the item pins, Plex) with the folder pins: a manual folder pin (an admin's identify) wins over
 * an item pin; an item pin wins over an arr folder pin, which only fills an item with no pin.
 */
export function applyFolderPins(
  pins: Map<string, PinnedIds>,
  folderItemPins: ReadonlyMap<string, PinnedIds>,
  manualItemIds: ReadonlySet<string>,
): void {
  for (const [id, ids] of folderItemPins) {
    if (manualItemIds.has(id) || !pins.has(id)) pins.set(id, ids)
  }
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

/** The pins one source holds, as they were written. */
export async function loadSourceFolderPins(
  db: LibraryDb,
  source: FolderPinRow['source'],
  onInvalid: (message: string) => void,
): Promise<FolderPinWrite[]> {
  const rows = parseRows(FolderPinRowSchema, await queryAll(db, FOLDER_PINS, 'path'), onInvalid)
  return rows
    .filter((row) => row.source === source)
    .map((row) => ({
      path: row.path,
      kind: row.kind,
      tvdbId: row.tvdbId,
      tmdbId: row.tmdbId,
    }))
}

/** Remove the pins of one source at these paths; the other source's pin at the same path stays. */
export async function removeFolderPins(
  db: LibraryDb,
  source: FolderPinRow['source'],
  paths: readonly string[],
): Promise<void> {
  for (const path of paths) {
    await db.deleteWhere(FOLDER_PINS, {
      where: { path: trimSlash(path), source },
    })
  }
}

/**
 * Clear an admin's pinned match at `path`; an arr pin under it stays. `setPinnedMatch` and
 * `clearPinnedMatch` are the actions a "match to…" screen will call: that screen is planned, it does not
 * exist yet.
 */
export async function clearFolderPin(
  db: LibraryDb,
  source: FolderPinRow['source'],
  path: string,
): Promise<void> {
  await removeFolderPins(db, source, [path])
}
