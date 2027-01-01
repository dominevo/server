/**
 * What people left on the entries a folder was catalogued as before it was used for a title: those
 * entries go at the next scan, so their resume points and list entries go to the title's own ids.
 */
import { type DbWrite, parseRows, queryAll, queryAllIn } from '../db.js'
import {
  ITEMS,
  type ItemRow,
  ItemRowSchema,
  PROGRESS,
  type ProgressRow,
  ProgressRowSchema,
  WATCHLIST,
  WatchlistRowSchema,
} from '../rows.js'
import type { BinContext } from './context.js'
import type { Title } from './title.js'

export interface Carry {
  readonly writes: readonly DbWrite[]
  /** Marks on entries that go and have no title to go to. */
  readonly lost: number
}

export const NO_CARRY: Carry = { writes: [], lost: 0 }

/** The id an entry at a used path gives way to; `null` when the title has nothing of its kind. */
function successors(
  title: Title,
  found: readonly { readonly row: ItemRow; readonly to: string }[],
  rows: readonly ItemRow[],
): ReadonlyMap<string, string | null> {
  const byPath = new Map(found.map(({ row, to }) => [to, row]))
  const out = new Map<string, string | null>()
  for (const row of rows) {
    const into = row.filePath === null ? undefined : byPath.get(row.filePath)
    if (into === undefined || row.id === into.id || row.id === title.item.id) continue
    out.set(row.id, into.id)
    // The series the folder was catalogued as: all of it joins the title's own.
    if (row.kind === 'episode' && row.parentId !== null && row.parentId !== title.item.id) {
      out.set(row.parentId, title.kind === 'series' ? title.item.id : null)
    }
  }
  return out
}

const markKey = (row: { readonly userId: string; readonly itemId: string }): string =>
  `${row.userId}\n${row.itemId}`

/** One row per person and title id, `prefer` picking between two. */
function merged<T extends { readonly userId: string; readonly itemId: string }>(
  rows: readonly T[],
  successor: ReadonlyMap<string, string | null>,
  prefer: (a: T, b: T) => T,
): readonly T[] {
  const moved = new Set<string>()
  const out = new Map<string, T>()
  for (const row of rows) {
    const to = successor.get(row.itemId)
    if (to === null) continue
    const at = to === undefined ? row : { ...row, itemId: to }
    if (to !== undefined) moved.add(markKey(at))
    const held = out.get(markKey(at))
    out.set(markKey(at), held === undefined ? at : prefer(held, at))
  }
  return [...out.values()].filter((row) => moved.has(markKey(row)))
}

export async function planCarry(
  ctx: BinContext,
  title: Title,
  found: readonly { readonly row: ItemRow; readonly to: string }[],
): Promise<Carry> {
  const all = parseRows(ItemRowSchema, await queryAll(ctx.deps.db, ITEMS, 'id'), ctx.invalid)
  const successor = successors(title, found, all)
  if (successor.size === 0) return NO_CARRY
  const ids = [...new Set([...successor.keys(), ...successor.values()])].filter(
    (id): id is string => id !== null,
  )
  const progress = parseRows(
    ProgressRowSchema,
    await queryAllIn(ctx.deps.db, PROGRESS, 'itemId', 'itemId', ids),
    ctx.invalid,
  )
  const listed = parseRows(
    WatchlistRowSchema,
    await queryAllIn(ctx.deps.db, WATCHLIST, 'itemId', 'itemId', ids),
    ctx.invalid,
  )
  const lost = [...progress, ...listed].filter((row) => successor.get(row.itemId) === null).length
  // The position of the later mark; watched on either side stays watched.
  const positions = merged<ProgressRow>(progress, successor, (a, b) => ({
    ...(b.updatedAt > a.updatedAt ? b : a),
    watched: a.watched || b.watched,
  }))
  const entries = merged(listed, successor, (a, b) => (b.addedAt < a.addedAt ? b : a))
  const upsert = (collection: string, rows: readonly Readonly<Record<string, unknown>>[]) =>
    rows.length === 0
      ? []
      : [{ op: 'upsertMany' as const, collection, conflict: ['userId', 'itemId'], rows }]
  return { writes: [...upsert(PROGRESS, positions), ...upsert(WATCHLIST, entries)], lost }
}
