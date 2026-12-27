/**
 * The titles one person left waiting: started, or followed, with something ready they have not
 * watched. Read from THEIR progress only. The copies of one title are one title: an episode watched
 * in one source is watched.
 */
import type { LibraryStore } from '../../library-store.js'
import type { ItemRow, ProgressRow } from '../../rows.js'
import { titleKeyOf } from '../title-key.js'

const READ_CHUNK = 200

export type WaitingReads = Pick<
  LibraryStore,
  'progressOf' | 'continueRemovals' | 'queryItems' | 'queryAllItems' | 'queryFiles' | 'visible'
>

export interface FollowedCopy {
  readonly libraryItemId: string
  readonly fromSeason: number
}

export interface WaitingTitle {
  /** What it is remembered by: the TMDB id, else the id of its item. */
  readonly key: string
  readonly row: ItemRow
  /** What comes next; `null` for a movie. */
  readonly next: { readonly season: number; readonly episode: number } | null
  /** How many episodes are ready from there on; 1 for a movie. */
  readonly ready: number
  readonly started: boolean
  /** Since when it waits: the later of the last time it was watched and the date of the file. */
  readonly since: number
}

interface Part {
  readonly season: number
  readonly episode: number
  readonly rows: readonly ItemRow[]
}

const isStarted = (row: ProgressRow): boolean => row.watched || row.positionMs > 0
/** When it was watched; never later than the hub heard of it, whatever the device's clock says. */
const watchedAt = ({ updatedAt, receivedAt }: ProgressRow): number =>
  Math.min(updatedAt, receivedAt ?? updatedAt)

async function inChunks<T>(
  ids: Iterable<string>,
  read: (chunk: string[]) => Promise<readonly T[]>,
): Promise<readonly T[]> {
  const wanted = [...new Set(ids)]
  const out: T[] = []
  for (let from = 0; from < wanted.length; from += READ_CHUNK)
    out.push(...(await read(wanted.slice(from, from + READ_CHUNK))))
  return out
}

const keyOf = (row: ItemRow): string =>
  row.tmdbId === null || (row.kind !== 'series' && row.kind !== 'movie')
    ? row.id
    : titleKeyOf(row.kind, row.tmdbId)

/** The titles by key, each with every copy the library holds. */
async function copiesByKey(
  store: WaitingReads,
  titleIds: Iterable<string>,
): Promise<ReadonlyMap<string, readonly ItemRow[]>> {
  const own = (await inChunks(titleIds, (id) => store.queryAllItems({ whereIn: { id } }))).filter(
    ({ kind }) => kind === 'series' || kind === 'movie',
  )
  const tmdbIds = [...new Set(own.flatMap(({ tmdbId }) => (tmdbId === null ? [] : [tmdbId])))]
  const others: ItemRow[] = []
  for (let from = 0; from < tmdbIds.length; from += READ_CHUNK) {
    const tmdbId = tmdbIds.slice(from, from + READ_CHUNK)
    others.push(...(await store.queryAllItems({ where: { topLevel: true }, whereIn: { tmdbId } })))
  }
  const wanted = new Set(own.map(keyOf))
  const out = new Map<string, Map<string, ItemRow>>()
  for (const row of [...own, ...others]) {
    const key = keyOf(row)
    if (!wanted.has(key)) continue
    out.set(key, (out.get(key) ?? new Map<string, ItemRow>()).set(row.id, row))
  }
  return new Map([...out].map(([key, rows]) => [key, [...rows.values()]]))
}

function partsOf(episodes: readonly ItemRow[]): readonly Part[] {
  const parts = new Map<string, Part>()
  for (const row of episodes) {
    const { seasonNumber: season, episodeNumber: episode } = row
    if (row.kind !== 'episode' || season === null || episode === null || season < 1) continue
    const key = `${String(season)}x${String(episode)}`
    parts.set(key, { season, episode, rows: [...(parts.get(key)?.rows ?? []), row] })
  }
  return [...parts.values()].toSorted((a, b) => a.season - b.season || a.episode - b.episode)
}

type Marks = ReadonlyMap<string, ProgressRow>

const marksOf = (rows: readonly ItemRow[], marks: Marks): readonly ProgressRow[] =>
  rows.flatMap(({ id }) => marks.get(id) ?? []).filter(isStarted)

function latest(rows: readonly ProgressRow[]): ProgressRow | undefined {
  return rows.toSorted((a, b) => watchedAt(b) - watchedAt(a))[0]
}

interface Waiting {
  readonly files: readonly ItemRow[]
  readonly next: WaitingTitle['next']
  readonly ready: number
}

/** From the episode last watched on, or from the first one wanted when none was. */
function nextOfSeries(
  parts: readonly Part[],
  marks: Marks,
  last: ProgressRow | undefined,
  fromSeason: number,
): Waiting | null {
  const at = parts.findIndex(({ rows }) => rows.some(({ id }) => id === last?.itemId))
  const waiting = parts
    .slice(Math.max(at, 0))
    .filter(
      ({ season, rows }) =>
        (last !== undefined || season >= fromSeason) &&
        rows.some(({ filePath }) => filePath !== null) &&
        !marksOf(rows, marks).some(({ watched }) => watched),
    )
  const [first] = waiting
  if (first === undefined) return null
  const { season, episode, rows } = first
  return { files: rows, next: { season, episode }, ready: waiting.length }
}

/** The own date of each of these files, by path. One later than now is not a date and is left out. */
async function fileDates(
  store: WaitingReads,
  rows: readonly ItemRow[],
  nowMs: number,
): Promise<ReadonlyMap<string, number>> {
  const files = await inChunks(
    rows.flatMap(({ filePath }) => filePath ?? []),
    (path) => store.queryFiles({ whereIn: { path }, limit: path.length }),
  )
  return new Map(
    files.flatMap(({ path, mtimeMs }) => (mtimeMs > nowMs ? [] : [[path, mtimeMs] as const])),
  )
}

/** When the first of these files was there: the later of the item's date and the file's own. */
function readySince(rows: readonly ItemRow[], dates: ReadonlyMap<string, number>): number {
  return Math.min(
    ...rows.flatMap(({ filePath, addedAt }) =>
      filePath === null ? [] : [Math.max(addedAt, dates.get(filePath) ?? 0)],
    ),
  )
}

/** A title that waits, before the dates of its files are read. */
interface Found extends Omit<WaitingTitle, 'since'> {
  readonly leftAt: number
  readonly files: readonly ItemRow[]
}

export interface WaitingAsk {
  readonly userId: string
  readonly followed: readonly FollowedCopy[]
  /** Titles left out, by `titleKeyOf`. */
  readonly stopped: ReadonlySet<string>
  readonly nowMs: number
}

/** Every title that waits for `userId`, the one left last first. A throw: could not be read. */
export async function readWaitingTitles(
  store: WaitingReads,
  { userId, followed, stopped, nowMs }: WaitingAsk,
): Promise<readonly WaitingTitle[]> {
  const marks: Marks = new Map((await store.progressOf(userId)).map((row) => [row.itemId, row]))
  const startedIds = [...marks.values()].filter(isStarted).map(({ itemId }) => itemId)
  const touched = await inChunks(startedIds, (id) => store.queryAllItems({ whereIn: { id } }))
  const fromSeasons = new Map(followed.map((f) => [f.libraryItemId, f.fromSeason]))
  const titles = await copiesByKey(store, [
    ...touched.map(({ id, parentId }) => parentId ?? id),
    ...fromSeasons.keys(),
  ])
  const removed = await store.continueRemovals(userId)
  const wanted = [...titles].filter(([key]) => !stopped.has(key))
  const rows = wanted.flatMap(([, copies]) => copies)
  const seenIds = new Set((await store.visible(userId, rows)).map(({ id }) => id))
  const episodes = await store.visible(
    userId,
    await inChunks(
      rows.filter((r) => r.kind === 'series' && seenIds.has(r.id)).map((r) => r.id),
      (parentId) => store.queryAllItems({ whereIn: { parentId } }),
    ),
  )
  const byParent = new Map<string, ItemRow[]>()
  for (const row of episodes) {
    if (row.parentId === null) continue
    byParent.set(row.parentId, [...(byParent.get(row.parentId) ?? []), row])
  }
  const out: Found[] = []
  for (const [key, copies] of wanted) {
    const [row] = copies
    // With one copy out of their reach the title is.
    if (row === undefined || copies.some(({ id }) => !seenIds.has(id))) continue
    const parts = partsOf(copies.flatMap(({ id }) => byParent.get(id) ?? []))
    const last = latest(marksOf([...copies, ...parts.flatMap((part) => part.rows)], marks))
    const removedAt = Math.max(0, ...copies.map(({ id }) => removed.get(id) ?? 0))
    // Taken out of "Continue watching", and not watched since.
    if (removedAt > 0 && (last === undefined || (last.receivedAt ?? 0) <= removedAt)) continue
    const follows = copies.flatMap(({ id }) => fromSeasons.get(id) ?? [])
    if (last === undefined && follows.length === 0) continue
    const isMovie = row.kind === 'movie'
    const movie: Waiting | null =
      copies.some(({ filePath }) => filePath !== null) &&
      !marksOf(copies, marks).some(({ watched }) => watched)
        ? { files: copies, next: null, ready: 1 }
        : null
    const waiting = isMovie ? movie : nextOfSeries(parts, marks, last, Math.min(...follows))
    if (waiting === null) continue
    out.push({
      key,
      row,
      next: waiting.next,
      ready: waiting.ready,
      started: last !== undefined,
      leftAt: last === undefined ? 0 : watchedAt(last),
      files: waiting.files,
    })
  }
  const dates = await fileDates(
    store,
    out.flatMap(({ files }) => files),
    nowMs,
  )
  return out
    .map(({ files, leftAt, ...title }) => ({
      ...title,
      since: Math.max(leftAt, readySince(files, dates)),
    }))
    .toSorted((a, b) => b.since - a.since)
}
