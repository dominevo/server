import type { IScopedLogger } from '@dominevo/types'
import type { StoreCounts } from './arr-import.js'
import { EMPTY_COUNTS } from './arr-import.js'
import { parseRows, queryAll, type DbData, type LibraryDb } from './db.js'
import type { LibraryStore } from './library-store.js'
import {
  BLOCKS,
  BlockRowSchema,
  MARKERS,
  MarkerRowSchema,
  CHOSEN_MATCHES,
  ChosenMatchRowSchema,
  type ChosenMatchRow,
  PINS,
  PinRowSchema,
  PROGRESS,
  ProgressRowSchema,
  WATCHLIST,
  WatchlistRowSchema,
  type BlockRow,
  type MarkerRow,
  type PinRow,
  type ProgressRow,
  type WatchlistRow,
} from './rows.js'

/** Everything keyed by one item id that an arr row can carry. */
export interface ItemState {
  readonly progress: readonly ProgressRow[]
  readonly watchlist: readonly WatchlistRow[]
  readonly blocks: readonly BlockRow[]
  readonly pins: readonly PinRow[]
  readonly markers: readonly MarkerRow[]
  readonly chosen: readonly ChosenMatchRow[]
}

export const NO_STATE: ItemState = {
  progress: [],
  watchlist: [],
  blocks: [],
  pins: [],
  markers: [],
  chosen: [],
}

function group<T extends { readonly itemId: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const row of rows) {
    const list = out.get(row.itemId)
    if (list === undefined) out.set(row.itemId, [row])
    else list.push(row)
  }
  return out
}

/**
 * A row whose person cannot be read hides its title from everybody, so it moves with the title: as
 * the text it was stored as, which reads back the same.
 */
function withPersonAsText(row: DbData): DbData {
  const userId = row['userId']
  return typeof userId === 'string' ? row : { ...row, userId: JSON.stringify(userId) }
}

/** The state of `ids`, read in one pass per collection (a scan per item would not scale). */
export async function loadStates(
  db: LibraryDb,
  ids: readonly string[],
  onInvalid: (message: string) => void,
): Promise<Map<string, ItemState>> {
  if (ids.length === 0) return new Map()
  const whereIn = { itemId: [...ids] }
  const progress = group(
    parseRows(ProgressRowSchema, await queryAll(db, PROGRESS, 'itemId', { whereIn }), onInvalid),
  )
  const watchlist = group(
    parseRows(WatchlistRowSchema, await queryAll(db, WATCHLIST, 'itemId', { whereIn }), onInvalid),
  )
  const blocks = group(
    parseRows(
      BlockRowSchema,
      (await queryAll(db, BLOCKS, 'itemId', { whereIn })).map(withPersonAsText),
      onInvalid,
    ),
  )
  const pins = group(
    parseRows(PinRowSchema, await queryAll(db, PINS, 'itemId', { whereIn }), onInvalid),
  )
  const markers = group(
    parseRows(MarkerRowSchema, await queryAll(db, MARKERS, 'itemId', { whereIn }), onInvalid),
  )
  const chosen = group(
    parseRows(
      ChosenMatchRowSchema,
      await queryAll(db, CHOSEN_MATCHES, 'itemId', { whereIn }),
      onInvalid,
    ),
  )
  return new Map(
    ids.map((id) => [
      id,
      {
        progress: progress.get(id) ?? [],
        watchlist: watchlist.get(id) ?? [],
        blocks: blocks.get(id) ?? [],
        pins: pins.get(id) ?? [],
        markers: markers.get(id) ?? [],
        chosen: chosen.get(id) ?? [],
      },
    ]),
  )
}

export interface StateCounts {
  readonly progress: StoreCounts
  readonly watchlist: StoreCounts
  readonly blocks: StoreCounts
  readonly pins: StoreCounts
  readonly markers: StoreCounts
}

export const NO_COUNTS: StateCounts = {
  progress: EMPTY_COUNTS,
  watchlist: EMPTY_COUNTS,
  blocks: EMPTY_COUNTS,
  pins: EMPTY_COUNTS,
  markers: EMPTY_COUNTS,
}

const bump = (counts: StoreCounts, key: keyof StoreCounts): StoreCounts => ({
  ...counts,
  [key]: counts[key] + 1,
})

/**
 * Copy what the arr item carried onto the target; with `dry` only count. The rules: progress newer
 * wins (the store's import path), watchlist is a union (the older add date stays), blocks keep the
 * target's when it has any, a pin is re-keyed unless the target holds one of that source, markers
 * are re-keyed unless the target has its own. Nothing is deleted here.
 */
export async function copyState(
  deps: {
    readonly db: LibraryDb
    readonly store: LibraryStore
    readonly logger: IScopedLogger
  },
  targetId: string,
  arr: ItemState,
  target: ItemState,
  dry: boolean,
): Promise<StateCounts> {
  let progress = EMPTY_COUNTS
  for (const row of arr.progress) {
    const held = target.progress.some((entry) => entry.userId === row.userId)
    const written = await deps.store.importProgress(
      row.userId,
      {
        itemId: targetId,
        positionMs: row.positionMs,
        durationMs: row.durationMs,
        updatedAt: row.updatedAt,
        watched: row.watched,
      },
      dry,
    )
    if (held && !written)
      deps.logger.info('arr import: progress kept, the target holds a newer one', {
        tags: { itemId: targetId },
        meta: { userId: row.userId },
      })
    progress = bump(progress, !held ? 'moved' : written ? 'merged' : 'collisions')
  }

  let watchlist = EMPTY_COUNTS
  const watchWrites: WatchlistRow[] = []
  for (const row of arr.watchlist) {
    const held = target.watchlist.find((entry) => entry.userId === row.userId)
    if (held === undefined) {
      watchlist = bump(watchlist, 'moved')
      watchWrites.push({ ...row, itemId: targetId })
    } else {
      watchlist = bump(watchlist, 'merged')
      if (row.addedAt < held.addedAt) watchWrites.push({ ...held, addedAt: row.addedAt })
    }
  }

  let blocks = EMPTY_COUNTS
  const blockWrites: BlockRow[] = []
  for (const row of arr.blocks) {
    if (target.blocks.some((entry) => entry.userId === row.userId))
      blocks = bump(blocks, 'collisions')
    else {
      blocks = bump(blocks, 'moved')
      blockWrites.push({ ...row, itemId: targetId })
    }
  }

  let pins = EMPTY_COUNTS
  const pinWrites: PinRow[] = []
  for (const row of arr.pins) {
    if (target.pins.some((entry) => entry.source === row.source)) pins = bump(pins, 'collisions')
    else {
      pins = bump(pins, 'moved')
      pinWrites.push({ ...row, itemId: targetId })
    }
  }

  let markers = EMPTY_COUNTS
  const markerWrites: MarkerRow[] = []
  for (const row of arr.markers) {
    if (target.markers.length > 0) markers = bump(markers, 'collisions')
    else {
      markers = bump(markers, 'moved')
      markerWrites.push({ ...row, itemId: targetId })
    }
  }

  // The choice follows the title; it is not counted with the rest.
  const chosenWrites =
    target.chosen.length > 0 ? [] : arr.chosen.map((row) => ({ ...row, itemId: targetId }))

  if (!dry) {
    const { db } = deps
    if (chosenWrites.length > 0) await db.upsertMany(CHOSEN_MATCHES, ['itemId'], chosenWrites)
    if (watchWrites.length > 0) await db.upsertMany(WATCHLIST, ['userId', 'itemId'], watchWrites)
    if (blockWrites.length > 0) await deps.store.addBlocks(blockWrites)
    if (pinWrites.length > 0) await db.upsertMany(PINS, ['itemId', 'source'], pinWrites)
    if (markerWrites.length > 0) await db.upsertMany(MARKERS, ['itemId'], markerWrites)
  }
  return { progress, watchlist, blocks, pins, markers }
}

/** Remove everything keyed by the arr id: the second half of copy-then-delete. */
export async function deleteState(db: LibraryDb, arrId: string): Promise<void> {
  const where = { itemId: arrId }
  await db.deleteWhere(PROGRESS, { where })
  await db.deleteWhere(WATCHLIST, { where })
  await db.deleteWhere(BLOCKS, { where })
  await db.deleteWhere(PINS, { where })
  await db.deleteWhere(MARKERS, { where })
  await db.deleteWhere(CHOSEN_MATCHES, { where })
}

/** True when anything is keyed by the item: such a row carries history that must not be orphaned. */
export function hasState(state: ItemState): boolean {
  return (
    state.progress.length > 0 ||
    state.watchlist.length > 0 ||
    state.blocks.length > 0 ||
    state.pins.length > 0 ||
    state.markers.length > 0 ||
    state.chosen.length > 0
  )
}
