/**
 * What an item looks like when what was said about it belongs to another title: only what its own
 * files say is left, until the chosen title is read.
 */
import { basename, dirname } from 'node:path'
import type { DbData } from './db.js'
import { foldTitle, guessFromFilename, seriesNameOfFolder, sortKey } from './naming.js'
import type { NewItem } from './new-item.js'
import type { ItemRow } from './rows.js'
import { seriesDirOf } from './sidecars.js'

export interface FileName {
  readonly title: string
  readonly year: number | null
}

/** The name the files give: a movie's file (or its folder, when only that says the year), a series' folder. */
export function nameOfFiles(
  kind: 'series' | 'movie',
  filePaths: readonly string[],
): FileName | null {
  const path = filePaths.toSorted()[0]
  if (path === undefined) return null
  if (kind === 'series') {
    const named = seriesNameOfFolder(basename(seriesDirOf(path)))
    return named.title === '' ? null : { title: named.title, year: named.year }
  }
  const file = guessFromFilename(basename(path), '')
  const folder = guessFromFilename(basename(dirname(path)), '')
  const fromFolder = folder.year !== null && folder.title !== '' && file.year === null
  const named = fromFolder ? folder : file
  return named.title === '' ? null : { title: named.title, year: named.year }
}

/**
 * The base name of a film's file, or of a series' folder, to show: no separator of any system ever
 * leaves with it.
 */
export function baseNameOf(kind: 'series' | 'movie', filePaths: readonly string[]): string | null {
  const first = filePaths.toSorted()[0]
  if (first === undefined) return null
  const path = first.replaceAll('\\', '/')
  const name = basename(kind === 'series' ? seriesDirOf(path) : path)
  // A drive or the current folder is no name.
  return name === '' || name === '.' || /^[a-z]:$/i.test(name) ? null : name
}

/** The id that decides an item: its own choice, else its series'. */
export function chosenIdOf(
  chosen: ReadonlyMap<string, number> | undefined,
  item: { readonly id: string; readonly parentId: string | null },
): number | undefined {
  return chosen?.get(item.id) ?? (item.parentId === null ? undefined : chosen?.get(item.parentId))
}

const episodeTitle = (
  series: string,
  item: { readonly seasonNumber: number | null; readonly episodeNumber: number | null },
): string => `${series} S${item.seasonNumber ?? 0}E${item.episodeNumber ?? 0}`

const titled = (title: string) => ({
  title,
  sortTitle: sortKey(title),
  titleFold: foldTitle(title),
})

/** Everything a source or a provider said, taken back. */
const UNSAID = {
  overview: null,
  translations: null,
  details: null,
  tvdbId: null,
  imdbId: null,
  posterSource: null,
  fanartSource: null,
  seasonPosters: null,
} as const

/** The chosen items of a harvest without what their sources say: it describes the title they were taken for. */
export function withoutMatch(
  items: readonly NewItem[],
  chosen: ReadonlyMap<string, number> | undefined,
): NewItem[] {
  if (chosen === undefined || chosen.size === 0) return [...items]
  const names = new Map<string, FileName>()
  for (const item of items) {
    if (item.kind !== 'series' && item.kind !== 'movie') continue
    const tmdbId = chosen.get(item.id)
    if (tmdbId === undefined) continue
    const paths = (
      item.kind === 'movie' ? [item] : items.filter((child) => child.parentId === item.id)
    ).flatMap((entry) => (entry.filePath === null ? [] : [entry.filePath]))
    names.set(item.id, nameOfFiles(item.kind, paths) ?? { title: `#${tmdbId}`, year: null })
  }
  return items.map((item) => {
    const tmdbId = chosenIdOf(chosen, item)
    if (tmdbId === undefined) return item
    if (item.kind === 'episode') {
      const series = item.parentId === null ? undefined : names.get(item.parentId)
      return {
        ...item,
        ...UNSAID,
        ...titled(episodeTitle(series?.title ?? `#${tmdbId}`, item)),
        tmdbId: null,
        year: null,
        titlePlaceholder: true,
      }
    }
    const name = names.get(item.id)
    return name === undefined
      ? item
      : { ...item, ...UNSAID, ...titled(name.title), year: name.year, tmdbId }
  })
}

/** The fields of a row that say which title it is. */
const MATCH_FIELDS = [
  'title',
  'sortTitle',
  'titleFold',
  'year',
  'overview',
  'translations',
  'details',
  'tvdbId',
  'tmdbId',
  'imdbId',
  'posterSource',
  'fanartSource',
  'seasonPosters',
  'matchSource',
  'matchRev',
] as const satisfies readonly (keyof ItemRow)[]

/** `write` with the match of the row already stored: an older or an empty answer changes none of it. */
export function keepStoredMatch(write: DbData, stored: ItemRow): DbData {
  return { ...write, ...Object.fromEntries(MATCH_FIELDS.map((key) => [key, stored[key] ?? null])) }
}

/** The match fields of `from` put on the stored row `row`. */
export function withMatchOf(row: ItemRow, from: NewItem): ItemRow {
  return {
    ...row,
    title: from.title,
    sortTitle: from.sortTitle,
    titleFold: from.titleFold,
    year: from.year,
    overview: from.overview,
    translations: from.translations ?? null,
    details: from.details ?? null,
    tvdbId: from.tvdbId,
    tmdbId: from.tmdbId,
    imdbId: from.imdbId,
    posterSource: from.posterSource,
    fanartSource: from.fanartSource,
    seasonPosters: from.seasonPosters ?? null,
    matchSource: from.matchSource ?? null,
  }
}

/** The rows of an item and its episodes while the title they belong to is not read. */
export function blankRows(
  item: ItemRow,
  episodes: readonly ItemRow[],
  tmdbId: number | null,
  rev: number,
): ItemRow[] {
  const kind = item.kind === 'series' ? 'series' : 'movie'
  const files = (kind === 'movie' ? [item] : episodes).flatMap((entry) =>
    entry.filePath === null ? [] : [entry.filePath],
  )
  const name = nameOfFiles(kind, files) ?? {
    title: tmdbId === null ? item.title : `#${tmdbId}`,
    year: null,
  }
  const blank = (row: ItemRow, title: string): ItemRow => ({
    ...row,
    ...UNSAID,
    ...titled(title),
    matchRev: rev,
  })
  return [
    {
      ...blank(item, name.title),
      year: name.year,
      tmdbId,
      matchSource: tmdbId === null ? null : 'chosen',
    },
    ...episodes.map((episode) => ({
      ...blank(episode, episodeTitle(name.title, episode)),
      year: null,
      tmdbId: null,
    })),
  ]
}
