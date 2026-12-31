/**
 * A choice is about what a source said an item was. An item id can come back for another title (a
 * library manager numbers from the start again after it is rebuilt), so a choice whose source now
 * names something else is taken away, and one whose item stays gone is forgotten.
 */
import type { IScopedLogger } from '@dominevo/types'
import { blankRows } from './chosen-items.js'
import { chosenIds, chosenRemoval, chosenWrite, loadChosen } from './chosen-store.js'
import { type LibraryDb, parseRows, queryAllIn } from './db.js'
import type { MatchGate } from './match-gate.js'
import { foldTitle } from './naming.js'
import type { NewItem } from './new-item.js'
import { CHOSEN_MATCHES, ITEMS, ItemRowSchema, type ItemRow, type SourceSays } from './rows.js'

/** A choice is kept this long after its item left the library. */
const GONE_KEPT_MS = 90 * 24 * 60 * 60 * 1000

export interface ChoiceDeps {
  readonly db: LibraryDb
  readonly gate: MatchGate
  readonly logger: IScopedLogger
  readonly now: () => number
}

/** What a harvested item says it is. An app's `0` is "no id". */
export function sourceSaysOf(item: NewItem): SourceSays {
  return {
    tmdbId: item.tmdbId || null,
    tvdbId: item.tvdbId || null,
    title: item.title,
    year: item.year || null,
  }
}

/** Films and series of a harvest, by id; the first one of an id, as the scan stores it. */
export function saidBy(items: readonly NewItem[]): ReadonlyMap<string, SourceSays> {
  const titles = items.filter((item) => item.kind === 'series' || item.kind === 'movie')
  return new Map(titles.toReversed().map((item) => [item.id, sourceSaysOf(item)]))
}

/** Decided by the ids both give; by title and year when they share none. */
export function namesAnother(was: SourceSays, now: SourceSays): boolean {
  const shared = (['tmdbId', 'tvdbId'] as const).filter(
    (key) => was[key] !== null && now[key] !== null,
  )
  if (shared.length > 0) return shared.some((key) => was[key] !== now[key])
  return foldTitle(was.title) !== foldTitle(now.title) || was.year !== now.year
}

/**
 * Takes one item's choice away together with what was read for it, and gives the rows as they are
 * now. `ticket` supersedes a choice asked before it. Call inside `gate.exclusive`.
 */
export async function removeChoice(
  { db, gate, logger, now }: ChoiceDeps,
  itemId: string,
  ticket: number,
): Promise<readonly ItemRow[]> {
  const read = async (field: 'id' | 'parentId'): Promise<ItemRow[]> =>
    parseRows(ItemRowSchema, await queryAllIn(db, ITEMS, 'id', field, [itemId]), (message) =>
      logger.warn(`dropped an unreadable ${ITEMS} row: ${message}`),
    )
  const [item] = await read('id')
  const rows = item === undefined ? [] : blankRows(item, await read('parentId'), null, now())
  await db.transact([
    chosenRemoval(itemId),
    ...(rows.length === 0
      ? []
      : [{ op: 'upsertMany' as const, collection: ITEMS, conflict: ['id'], rows }]),
  ])
  gate.noteChoice(
    itemId,
    ticket,
    rows.map((row) => row.id),
  )
  return rows
}

export interface SettledChoices {
  /** The choices that stand, TMDB id by item id. */
  readonly chosen: ReadonlyMap<string, number>
  /** The items whose choice was dropped. */
  readonly dropped: ReadonlySet<string>
  /** Their rows, with what was read for the choice taken away. */
  readonly blanked: readonly ItemRow[]
}

/** Holds each choice against what the sources say now. Call inside `gate.exclusive`. */
export async function settleChoices(
  deps: ChoiceDeps,
  said: ReadonlyMap<string, SourceSays>,
): Promise<SettledChoices> {
  const { db, gate, logger } = deps
  const stored = await loadChosen(db, (message) =>
    logger.warn(`dropped an unreadable choice: ${message}`),
  )
  const dropped = new Set<string>()
  const blanked: ItemRow[] = []
  for (const row of stored.values()) {
    const now = said.get(row.itemId)
    if (now === undefined) continue
    const was = row.sourceSays ?? null
    if (was === null) {
      await db.transact([chosenWrite({ ...row, sourceSays: now })])
    } else if (namesAnother(was, now)) {
      blanked.push(...(await removeChoice(deps, row.itemId, gate.ticket())))
      // The answer of the scan that found this out is the one to store.
      gate.release([row.itemId, ...blanked.map((entry) => entry.id)])
      dropped.add(row.itemId)
      logger.warn('chosen title dropped: its source now names another title', {
        tags: { itemId: row.itemId },
        meta: { reason: 'source-names-another', was: was.title, now: now.title },
      })
    }
  }
  const standing = [...chosenIds(stored)].filter(([id]) => !dropped.has(id))
  return { chosen: new Map(standing), dropped, blanked }
}

/** Forgets the choices of items the library has not held for 90 days. */
export async function ageChoices({ db, gate, logger, now }: ChoiceDeps): Promise<void> {
  await gate.exclusive(async () => {
    const stored = await loadChosen(db, (message) =>
      logger.warn(`dropped an unreadable choice: ${message}`),
    )
    if (stored.size === 0) return
    const held = new Set(
      (await queryAllIn(db, ITEMS, 'id', 'id', [...stored.keys()])).map((row) => String(row['id'])),
    )
    const at = now()
    for (const row of stored.values()) {
      const goneAt = row.goneAt ?? null
      if (held.has(row.itemId)) {
        if (goneAt !== null) await db.transact([chosenWrite({ ...row, goneAt: null })])
      } else if (goneAt === null) {
        await db.transact([chosenWrite({ ...row, goneAt: at })])
      } else if (at - goneAt >= GONE_KEPT_MS) {
        await db.deleteWhere(CHOSEN_MATCHES, { where: { itemId: row.itemId } })
        logger.info('chosen title forgotten: its item is gone', { tags: { itemId: row.itemId } })
      }
    }
  })
}
