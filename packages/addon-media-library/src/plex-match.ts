import { foldTitle, mapPath } from './naming.js'
import type { PinnedIds, PinWrite } from './pins.js'
import type { PlexCatalog, PlexIds } from './plex-client.js'
import type { ItemRow } from './rows.js'

export const UNMATCHED_LISTED = 20

/** How a Plex item was matched to ours. */
export type MatchVia = 'tmdb' | 'imdb' | 'tvdb' | 'series' | 'path'

export interface CatalogMatch {
  /** Plex rating key → our item id, for movies and episodes. */
  readonly itemByRatingKey: ReadonlyMap<string, string>
  /** Ids Plex holds that our item lacks or disagrees with. */
  readonly pins: readonly PinWrite[]
  /** Items matched this run whose earlier Plex pin no longer applies. */
  readonly stalePins: readonly string[]
  readonly matched: number
  readonly unmatched: number
  /** The first titles that matched nothing. */
  readonly unmatchedTitles: readonly string[]
  readonly via: Readonly<Record<MatchVia, number>>
}

export interface PathMapping {
  readonly from: string
  readonly to: string
}

type IdKey = 'tmdbId' | 'imdbId' | 'tvdbId'
const ID_ORDER: readonly { readonly key: IdKey; readonly via: MatchVia }[] = [
  { key: 'tmdbId', via: 'tmdb' },
  { key: 'imdbId', via: 'imdb' },
  { key: 'tvdbId', via: 'tvdb' },
]

/** An index that answers only when exactly one item holds the key: two holders is not a match, it is a guess. */
class UniqueIndex<K> {
  private readonly rows = new Map<K, ItemRow[]>()
  add(key: K | null, row: ItemRow): void {
    if (key === null) return
    const held = this.rows.get(key)
    if (held === undefined) this.rows.set(key, [row])
    else held.push(row)
  }
  get(key: K | null): ItemRow | null {
    if (key === null) return null
    const held = this.rows.get(key)
    return held !== undefined && held.length === 1 ? (held[0] ?? null) : null
  }
}

/**
 * A pin is only for an id the item lacks. A field the row already holds does not count as held when it
 * is the very value an earlier Plex pin supplied: that pin is still doing its job.
 */
function pinFor(row: ItemRow, ids: PlexIds, earlier: PinnedIds | undefined): PinWrite | null {
  const open = <T extends number | string>(
    plex: T | null,
    ours: T | null,
    pinned: T | null | undefined,
  ): T | null => (plex !== null && (ours === null || ours === pinned) ? plex : null)
  const next: PinnedIds = {
    tmdbId: open(ids.tmdbId, row.tmdbId, earlier?.tmdbId),
    imdbId: open(ids.imdbId, row.imdbId, earlier?.imdbId),
    tvdbId: open(ids.tvdbId, row.tvdbId, earlier?.tvdbId),
  }
  return next.tmdbId === null && next.imdbId === null && next.tvdbId === null
    ? null
    : { itemId: row.id, kind: row.kind, ids: next }
}

function idIndexes(rows: readonly ItemRow[]): Record<IdKey, UniqueIndex<number | string>> {
  const indexes = {
    tmdbId: new UniqueIndex<number | string>(),
    imdbId: new UniqueIndex<number | string>(),
    tvdbId: new UniqueIndex<number | string>(),
  }
  for (const row of rows) {
    indexes.tmdbId.add(row.tmdbId, row)
    indexes.imdbId.add(row.imdbId, row)
    indexes.tvdbId.add(row.tvdbId, row)
  }
  return indexes
}

function byIds(
  indexes: Record<IdKey, UniqueIndex<number | string>>,
  ids: PlexIds,
): { readonly row: ItemRow; readonly via: MatchVia } | null {
  for (const { key, via } of ID_ORDER) {
    const row = indexes[key].get(ids[key])
    if (row !== null) return { row, via }
  }
  return null
}

const two = (n: number): string => String(n).padStart(2, '0')

/**
 * Match Plex's catalogue to ours without guessing: a movie by tmdb, then imdb, then tvdb; an episode by
 * its series (ids, then an exact title and year) and its season and episode number; and, for what is
 * left, the file path (mapped from Plex's view of the disk to this hub's) equal to our item's file.
 */
export function matchCatalog(
  catalog: PlexCatalog,
  ours: readonly ItemRow[],
  paths: PathMapping,
  earlier: ReadonlyMap<string, PinnedIds> = new Map(),
): CatalogMatch {
  const movies = ours.filter((row) => row.kind === 'movie')
  const series = ours.filter((row) => row.kind === 'series')
  const episodes = ours.filter((row) => row.kind === 'episode')
  const movieIds = idIndexes(movies)
  const seriesIds = idIndexes(series)
  const byPath = new Map<string, ItemRow>()
  for (const row of [...movies, ...episodes])
    if (row.filePath !== null) byPath.set(row.filePath, row)
  const byTitle = new Map<string, ItemRow[]>()
  for (const row of series) {
    const key = foldTitle(row.title)
    byTitle.set(key, [...(byTitle.get(key) ?? []), row])
  }
  const episodeAt = new Map<string, ItemRow>()
  const duplicated = new Set<string>()
  for (const row of episodes) {
    if (row.parentId === null || row.seasonNumber === null || row.episodeNumber === null) continue
    const key = `${row.parentId}\u0000${row.seasonNumber}\u0000${row.episodeNumber}`
    if (episodeAt.has(key)) duplicated.add(key)
    episodeAt.set(key, row)
  }

  const itemByRatingKey = new Map<string, string>()
  const pins = new Map<string, PinWrite>()
  const judged = new Set<string>()
  const judge = (row: ItemRow, ids: PlexIds): void => {
    judged.add(row.id)
    const pin = pinFor(row, ids, earlier.get(row.id))
    if (pin !== null) pins.set(row.id, pin)
  }
  const unmatchedTitles: string[] = []
  const via: Record<MatchVia, number> = {
    tmdb: 0,
    imdb: 0,
    tvdb: 0,
    series: 0,
    path: 0,
  }
  let matched = 0
  let unmatched = 0

  const hit = (ratingKey: string, row: ItemRow, how: MatchVia, ids: PlexIds | null): void => {
    itemByRatingKey.set(ratingKey, row.id)
    via[how] += 1
    matched += 1
    if (ids !== null) judge(row, ids)
  }
  const miss = (title: string): void => {
    unmatched += 1
    if (unmatchedTitles.length < UNMATCHED_LISTED) unmatchedTitles.push(title)
  }
  const pathMatch = (files: readonly string[]): ItemRow | null => {
    for (const file of files) {
      const row = byPath.get(mapPath(file, paths.from, paths.to))
      if (row !== undefined) return row
    }
    return null
  }

  for (const movie of catalog.movies) {
    const found = byIds(movieIds, movie.ids)
    if (found !== null) {
      hit(movie.ratingKey, found.row, found.via, movie.ids)
      continue
    }
    const viaPath = pathMatch(movie.files)
    if (viaPath !== null && viaPath.kind === 'movie')
      hit(movie.ratingKey, viaPath, 'path', movie.ids)
    else miss(movie.year === null ? movie.title : `${movie.title} (${movie.year})`)
  }

  const seriesOf = new Map<string, ItemRow>()
  for (const show of catalog.shows) {
    const found = byIds(seriesIds, show.ids)
    if (found !== null) {
      seriesOf.set(show.ratingKey, found.row)
      judge(found.row, show.ids)
      continue
    }
    const named = byTitle.get(foldTitle(show.title)) ?? []
    const sameYear = named.filter(
      (row) => row.year === null || show.year === null || row.year === show.year,
    )
    const only = sameYear.length === 1 ? sameYear[0] : undefined
    if (only !== undefined) {
      seriesOf.set(show.ratingKey, only)
      judge(only, show.ids)
    }
  }

  for (const episode of catalog.episodes) {
    const label = `${episode.showTitle} S${two(episode.season ?? 0)}E${two(episode.episode ?? 0)}`
    const show = seriesOf.get(episode.showRatingKey)
    if (show !== undefined && episode.season !== null && episode.episode !== null) {
      const key = `${show.id}\u0000${episode.season}\u0000${episode.episode}`
      const row = duplicated.has(key) ? undefined : episodeAt.get(key)
      if (row !== undefined) {
        hit(episode.ratingKey, row, 'series', null)
        continue
      }
    }
    const viaPath = pathMatch(episode.files)
    if (viaPath !== null && viaPath.kind === 'episode')
      hit(episode.ratingKey, viaPath, 'path', null)
    else miss(label)
  }

  return {
    itemByRatingKey,
    pins: [...pins.values()],
    stalePins: [...judged].filter((id) => earlier.has(id) && !pins.has(id)),
    matched,
    unmatched,
    unmatchedTitles,
    via,
  }
}
