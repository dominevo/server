/** The titles people chose, as stored. They win over every other source and no scan removes them. */
import { type DbWrite, type LibraryDb, parseRows, queryAll } from './db.js'
import { CHOSEN_MATCHES, ChosenMatchRowSchema, type ChosenMatchRow } from './rows.js'

export async function loadChosen(
  db: LibraryDb,
  onInvalid: (message: string) => void,
): Promise<ReadonlyMap<string, ChosenMatchRow>> {
  const rows = parseRows(
    ChosenMatchRowSchema,
    await queryAll(db, CHOSEN_MATCHES, 'itemId'),
    onInvalid,
  )
  return new Map(rows.map((row) => [row.itemId, row]))
}

/** The chosen TMDB id by item id, as the metadata step asks for it. */
export function chosenIds(
  chosen: ReadonlyMap<string, ChosenMatchRow>,
): ReadonlyMap<string, number> {
  return new Map([...chosen.values()].map((row) => [row.itemId, row.tmdbId]))
}

export function chosenWrite(row: ChosenMatchRow): DbWrite {
  return { op: 'upsertMany', collection: CHOSEN_MATCHES, conflict: ['itemId'], rows: [row] }
}

export function chosenRemoval(itemId: string): DbWrite {
  return { op: 'deleteWhere', collection: CHOSEN_MATCHES, filter: { where: { itemId } } }
}
