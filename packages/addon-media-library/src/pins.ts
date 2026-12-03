import type { LibraryDb } from './db.js'
import { parseRows, queryAll } from './db.js'
import { PINS, PinRowSchema, type PinRow, type PinSource } from './rows.js'

/** The ids a pin holds, already resolved across sources. */
export interface PinnedIds {
  readonly tvdbId: number | null
  readonly tmdbId: number | null
  readonly imdbId: string | null
}

const NO_IDS: PinnedIds = { tvdbId: null, tmdbId: null, imdbId: null }

/** A pin source outranks the ones after it: an admin's identify beats an import. */
const PRECEDENCE: readonly PinSource[] = ['manual', 'plex']

export interface PinWrite {
  readonly itemId: string
  readonly kind: PinRow['kind']
  readonly ids: PinnedIds
}

/** Fold the pins of one item per field, the highest-ranked source first. */
export function resolvePins(rows: readonly PinRow[]): Map<string, PinnedIds> {
  const out = new Map<string, PinnedIds>()
  const ranked = rows.toSorted(
    (a, b) => PRECEDENCE.indexOf(a.source) - PRECEDENCE.indexOf(b.source),
  )
  for (const row of ranked) {
    const held = out.get(row.itemId) ?? NO_IDS
    out.set(row.itemId, {
      tvdbId: held.tvdbId ?? row.tvdbId,
      tmdbId: held.tmdbId ?? row.tmdbId,
      imdbId: held.imdbId ?? row.imdbId,
    })
  }
  return out
}

export function hasAnyId(ids: PinnedIds): boolean {
  return ids.tvdbId !== null || ids.tmdbId !== null || ids.imdbId !== null
}

/** Every pin, resolved. A row that does not parse is dropped and reported. */
export async function loadPins(
  db: LibraryDb,
  onInvalid: (message: string) => void,
): Promise<Map<string, PinnedIds>> {
  return resolvePins(parseRows(PinRowSchema, await queryAll(db, PINS, 'itemId'), onInvalid))
}

/** Write pins of one `source`; a rescan never touches this collection. */
export async function writePins(
  db: LibraryDb,
  source: PinSource,
  writes: readonly PinWrite[],
  now: number,
): Promise<void> {
  const rows = writes
    .filter((write) => hasAnyId(write.ids))
    .map((write) => ({
      itemId: write.itemId,
      source,
      kind: write.kind,
      tvdbId: write.ids.tvdbId,
      tmdbId: write.ids.tmdbId,
      imdbId: write.ids.imdbId,
      pinnedAt: now,
    }))
  if (rows.length > 0) await db.upsertMany(PINS, ['itemId', 'source'], rows)
}

/** The pins one source holds, per item (an import compares its new answer with what it pinned before). */
export async function loadSourcePins(
  db: LibraryDb,
  source: PinSource,
  onInvalid: (message: string) => void,
): Promise<Map<string, PinnedIds>> {
  const rows = parseRows(PinRowSchema, await queryAll(db, PINS, 'itemId'), onInvalid).filter(
    (row) => row.source === source,
  )
  return resolvePins(rows)
}

/** Remove the pins of one `source` for these items. Another source's pin is never touched. */
export async function deletePins(
  db: LibraryDb,
  source: PinSource,
  itemIds: readonly string[],
): Promise<number> {
  if (itemIds.length === 0) return 0
  return db.deleteWhere(PINS, { where: { source }, whereIn: { itemId: [...itemIds] } })
}
