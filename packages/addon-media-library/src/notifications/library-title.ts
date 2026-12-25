/** What the library holds now of what arrived: the title, its episodes and how long they run. */
import type { LibraryStore } from '../library-store.js'
import type { ItemRow } from '../rows.js'
import type { Occurrence } from './occurrences.js'
import type { ReadyEpisode, ReadyTitle } from './ready-message.js'
import { episodePart, MOVIE_PART } from './title-key.js'

const READ_CHUNK = 200

export type TitleReads = Pick<LibraryStore, 'queryItems' | 'queryFiles'>

async function rowsOf(store: TitleReads, ids: readonly string[]): Promise<readonly ItemRow[]> {
  const rows: ItemRow[] = []
  for (let from = 0; from < ids.length; from += READ_CHUNK) {
    const chunk = ids.slice(from, from + READ_CHUNK)
    rows.push(...(await store.queryItems({ whereIn: { id: chunk }, limit: chunk.length })))
  }
  return rows
}

/** Path → whole minutes; a file that was not measured is not in it. */
async function measured(
  store: TitleReads,
  rows: readonly ItemRow[],
): Promise<ReadonlyMap<string, number>> {
  const paths = rows.flatMap((row) => (row.filePath === null ? [] : [row.filePath]))
  const minutes = new Map<string, number>()
  for (let from = 0; from < paths.length; from += READ_CHUNK) {
    const chunk = paths.slice(from, from + READ_CHUNK)
    for (const file of await store.queryFiles({ whereIn: { path: chunk }, limit: chunk.length })) {
      if (file.durationMs !== null) minutes.set(file.path, Math.round(file.durationMs / 60_000))
    }
  }
  return minutes
}

export async function readReadyTitle(
  store: TitleReads,
  { kind, titleId, items: arrived }: Pick<Occurrence, 'kind' | 'titleId' | 'items'>,
): Promise<ReadyTitle | null> {
  const itemIds = arrived.map(({ id }) => id)
  const rows = await rowsOf(store, [...new Set([titleId, ...itemIds])])
  // An item whose file went away again is not ready to watch.
  const items = rows.filter((item) => itemIds.includes(item.id) && item.filePath !== null)
  const files = await measured(store, items)
  const minutesOf = (item: ItemRow): number | null =>
    (item.filePath === null ? undefined : files.get(item.filePath)) ||
    (item.details?.runtimeMinutes ?? null)
  if (kind === 'movie') {
    const held = items.find(({ id }) => id === titleId) ?? items[0]
    return held === undefined ? null : { kind, row: held, minutes: minutesOf(held) }
  }
  const row = rows.find((candidate) => candidate.id === titleId)
  if (row === undefined) return null
  const episodes = items.flatMap((item): ReadyEpisode[] =>
    item.seasonNumber === null || item.episodeNumber === null
      ? []
      : [
          {
            row: item,
            season: item.seasonNumber,
            episode: item.episodeNumber,
            minutes: minutesOf(item),
          },
        ],
  )
  // Two files of one episode are one episode.
  const each = new Map(episodes.map((e) => [episodePart(e.season, e.episode), e]))
  return each.size === 0 ? null : { kind, row, episodes: [...each.values()] }
}

/** The parts of an occurrence the library holds now. */
export function partsOf(title: ReadyTitle): ReadonlySet<string> {
  return new Set(
    title.kind === 'movie'
      ? [MOVIE_PART]
      : title.episodes.map(({ season, episode }) => episodePart(season, episode)),
  )
}
