/**
 * The catalogue rows of files that are in the bin. The scan removes a row whose file is gone, with
 * its watchlist rows, and in time the chosen match; a restore puts back what is missing, so ids,
 * dates, lists and the match are what they were. Marks and progress are never removed.
 */

import { chosenWrite } from '../chosen-store.js'
import { type DbData, type LibraryDb, parseRows, queryAllIn } from '../db.js'
import {
  CHOSEN_MATCHES,
  ChosenMatchRowSchema,
  ITEMS,
  WATCHLIST,
  WatchlistRowSchema,
} from '../rows.js'
import type { Snapshot } from './records.js'
import type { Title } from './title.js'

export async function snapshotOf(
  db: LibraryDb,
  title: Title,
  itemIds: ReadonlySet<string>,
  invalid: (message: string) => void,
): Promise<Snapshot> {
  const items = [title.item, ...title.rows.filter((row) => row.id !== title.item.id)].filter(
    (row) => row.id === title.item.id || itemIds.has(row.id),
  )
  const ids = items.map((row) => row.id)
  return {
    items,
    watchlist: parseRows(
      WatchlistRowSchema,
      await queryAllIn(db, WATCHLIST, 'userId', 'itemId', ids),
      invalid,
    ),
    chosen: parseRows(
      ChosenMatchRowSchema,
      await queryAllIn(db, CHOSEN_MATCHES, 'itemId', 'itemId', ids),
      invalid,
    ),
  }
}

const idsIn = (rows: readonly DbData[], column: string): ReadonlySet<string> =>
  new Set(rows.map((row) => String(row[column])))

/** Put back the rows of the restored files and of their series, where there is none now. */
export async function restoreCatalogue(
  db: LibraryDb,
  snapshot: Snapshot,
  restored: ReadonlySet<string>,
): Promise<void> {
  const back = snapshot.items.filter((row) => row.filePath !== null && restored.has(row.filePath))
  const parents = new Set(back.map((row) => row.parentId))
  const wanted = [
    ...back,
    ...snapshot.items.filter((row) => parents.has(row.id) && !back.includes(row)),
  ]
  if (wanted.length === 0) return
  const ids = wanted.map((row) => row.id)
  const held = idsIn(await queryAllIn(db, ITEMS, 'id', 'id', ids), 'id')
  const missing = wanted.filter((row) => !held.has(row.id))
  if (missing.length > 0) await db.upsertMany(ITEMS, ['id'], missing)
  const gone = new Set(missing.map((row) => row.id))
  const listed = snapshot.watchlist.filter((row) => gone.has(row.itemId))
  if (listed.length > 0) await db.upsertMany(WATCHLIST, ['userId', 'itemId'], listed)
  for (const choice of snapshot.chosen.filter((row) => ids.includes(row.itemId))) {
    const now = await db.query(CHOSEN_MATCHES, { where: { itemId: choice.itemId }, limit: 1 })
    if (now.length === 0) await db.transact([chosenWrite({ ...choice, goneAt: null })])
  }
}
