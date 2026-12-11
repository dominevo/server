import { open, readdir } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { NFO_MAX_BYTES, type NfoData, parseNfo } from './nfo.js'
import { VIDEO_EXTENSIONS } from './folder-walker.js'
import type { ItemDetails } from './item-details.js'
import type { TranslationMap } from './metadata.js'

/** The local image kind is stored in an item's cover column as `local:<absolute path>`. */
export const LOCAL_PREFIX = 'local:'

export function localCover(path: string): string {
  return `${LOCAL_PREFIX}${path}`
}

/** The absolute path of a `local:` cover, or `null` when the value is not one. */
export function localCoverPath(value: string): string | null {
  return value.startsWith(LOCAL_PREFIX) ? value.slice(LOCAL_PREFIX.length) : null
}

const IMAGE_EXTENSIONS: readonly string[] = ['.jpg', '.jpeg', '.png']

/** One directory's entry names, lower-cased to the real name: sidecars are matched case-insensitively. */
export type DirListing = ReadonlyMap<string, string>

/** What the scanner reads from disk besides the media itself; a scan-long cache keeps it to one listing per folder. */
export interface LocalReader {
  list(dir: string): Promise<DirListing>
  nfo(path: string): Promise<NfoData | null>
}

export function createLocalReader(): LocalReader {
  const listings = new Map<string, Promise<DirListing>>()
  return {
    list(dir) {
      const cached = listings.get(dir)
      if (cached !== undefined) return cached
      const read = readdir(dir).then(
        (names) => new Map(names.map((name) => [name.toLowerCase(), name])),
        () => new Map<string, string>(),
      )
      listings.set(dir, read)
      return read
    },
    async nfo(path) {
      try {
        const handle = await open(path, 'r')
        try {
          const buffer = Buffer.alloc(NFO_MAX_BYTES + 1)
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
          if (bytesRead > NFO_MAX_BYTES) return null
          return parseNfo(buffer.subarray(0, bytesRead).toString('utf8'))
        } finally {
          await handle.close()
        }
      } catch {
        return null
      }
    },
  }
}

/** A season folder: `Season 02`, `Season2`, `S02`, `S 02`, `Specials` (season 0). */
export function seasonOfFolder(name: string): number | null {
  const trimmed = name.trim()
  if (/^specials?$/i.test(trimmed)) return 0
  const match =
    /^(?:season|stagione|s)[\s._-]*(\d{1,3})(?:[\s._-]+[([]?(?:sub[\s._-]?)?(?:ita|eng|multi|dual|dub)[)\]]?)?$/i.exec(
      trimmed,
    )
  return match?.[1] === undefined ? null : Number(match[1])
}

/** The folder that holds a show: the file's folder, or its parent when that is a season folder. */
export function seriesDirOf(filePath: string): string {
  const parent = dirname(filePath)
  return seasonOfFolder(basename(parent)) === null ? parent : dirname(parent)
}

/** The metadata the sidecars of one item answer; `null` is "no answer", so the next step is asked. */
export interface LocalFields {
  readonly title: string | null
  readonly year: number | null
  readonly overview: string | null
  /** Other languages of the title and overview; only an online provider supplies them. */
  readonly translations: TranslationMap | null
  /** Genres, rating, crew and cast; only an online provider supplies them. */
  readonly details: ItemDetails | null
  readonly tvdbId: number | null
  readonly tmdbId: number | null
  readonly imdbId: string | null
  readonly poster: string | null
  readonly fanart: string | null
  /** Series only: a poster source per season number. */
  readonly seasonPosters: Readonly<Record<string, string>> | null
  readonly season: number | null
  readonly episode: number | null
}

export const NO_LOCAL: LocalFields = {
  title: null,
  year: null,
  overview: null,
  translations: null,
  details: null,
  tvdbId: null,
  tmdbId: null,
  imdbId: null,
  poster: null,
  fanart: null,
  seasonPosters: null,
  season: null,
  episode: null,
}

function fromNfo(nfo: NfoData | null): LocalFields {
  if (nfo === null) return NO_LOCAL
  return {
    ...NO_LOCAL,
    title: nfo.title,
    year: nfo.year,
    overview: nfo.plot,
    tvdbId: nfo.tvdbId,
    tmdbId: nfo.tmdbId,
    imdbId: nfo.imdbId,
    season: nfo.season,
    episode: nfo.episode,
  }
}

/** First candidate base name (without extension) that exists in `listing` with an image extension. */
function firstImage(dir: string, listing: DirListing, bases: readonly string[]): string | null {
  for (const base of bases) {
    for (const extension of IMAGE_EXTENSIONS) {
      const real = listing.get(`${base.toLowerCase()}${extension}`)
      if (real !== undefined) return localCover(join(dir, real))
    }
  }
  return null
}

function pick<T>(...values: readonly (T | null)[]): T | null {
  for (const value of values) if (value !== null) return value
  return null
}

function merge(first: LocalFields, second: LocalFields): LocalFields {
  return {
    title: pick(first.title, second.title),
    year: pick(first.year, second.year),
    overview: pick(first.overview, second.overview),
    translations: pick(first.translations, second.translations),
    details: pick(first.details, second.details),
    tvdbId: pick(first.tvdbId, second.tvdbId),
    tmdbId: pick(first.tmdbId, second.tmdbId),
    imdbId: pick(first.imdbId, second.imdbId),
    poster: pick(first.poster, second.poster),
    fanart: pick(first.fanart, second.fanart),
    seasonPosters: pick(first.seasonPosters, second.seasonPosters),
    season: pick(first.season, second.season),
    episode: pick(first.episode, second.episode),
  }
}

function videoCount(listing: DirListing): number {
  let count = 0
  for (const name of listing.keys()) if (VIDEO_EXTENSIONS.has(extname(name))) count += 1
  return count
}

/** The spellings of a season's poster next to the series: `season01-poster`, `season01`; season 0 is also `season-specials-poster`. */
function seasonPosterNames(season: number): string[] {
  const two = String(season).padStart(2, '0')
  return [
    ...(season === 0 ? ['season-specials-poster', 'season-specials'] : []),
    `season${two}-poster`,
    `season${two}`,
  ]
}

/** The season numbers a listing holds a poster for, as `season01-poster.jpg` / `season01.png` / `season-specials-poster.jpg`. */
function localSeasonPosters(
  dir: string,
  listing: DirListing,
): Readonly<Record<string, string>> | null {
  const found: Record<string, string> = {}
  for (let season = 0; season <= 99; season += 1) {
    const poster = firstImage(dir, listing, seasonPosterNames(season))
    if (poster !== null) found[String(season)] = poster
  }
  return Object.keys(found).length === 0 ? null : found
}

/** `tvshow.nfo`, `poster.*`, `folder.*`, `fanart.*` and the season posters of a series folder. */
export async function localSeries(reader: LocalReader, seriesDir: string): Promise<LocalFields> {
  const listing = await reader.list(seriesDir)
  const nfoName = listing.get('tvshow.nfo')
  const nfo = nfoName === undefined ? null : await reader.nfo(join(seriesDir, nfoName))
  return {
    ...fromNfo(nfo?.root === 'tvshow' ? nfo : null),
    poster: firstImage(seriesDir, listing, ['poster', 'folder']),
    fanart: firstImage(seriesDir, listing, ['fanart']),
    seasonPosters: localSeasonPosters(seriesDir, listing),
  }
}

/** `<episode>.nfo` and `<episode>-thumb.*` next to the file. */
export async function localEpisode(reader: LocalReader, filePath: string): Promise<LocalFields> {
  const dir = dirname(filePath)
  const base = basename(filePath, extname(filePath))
  const listing = await reader.list(dir)
  const nfoName = listing.get(`${base.toLowerCase()}.nfo`)
  const nfo = nfoName === undefined ? null : await reader.nfo(join(dir, nfoName))
  return {
    ...fromNfo(nfo?.root === 'episodedetails' ? nfo : null),
    poster: firstImage(dir, listing, [`${base}-thumb`]),
  }
}

/**
 * `<movie>.nfo` / `movie.nfo` and the matching posters. A name that applies to the whole
 * folder (`poster.jpg`, `movie.nfo`) is taken only when the folder holds this one video.
 */
export async function localMovie(reader: LocalReader, filePath: string): Promise<LocalFields> {
  const dir = dirname(filePath)
  const base = basename(filePath, extname(filePath))
  const listing = await reader.list(dir)
  const solo = videoCount(listing) <= 1
  const named = listing.get(`${base.toLowerCase()}.nfo`)
  const shared = solo ? listing.get('movie.nfo') : undefined
  const own = named === undefined ? null : await reader.nfo(join(dir, named))
  const folderWide = shared === undefined ? null : await reader.nfo(join(dir, shared))
  const nfo = merge(
    fromNfo(own?.root === 'movie' ? own : null),
    fromNfo(folderWide?.root === 'movie' ? folderWide : null),
  )
  return {
    ...nfo,
    poster: firstImage(dir, listing, [`${base}-poster`, ...(solo ? ['poster', 'folder'] : [])]),
    fanart: firstImage(dir, listing, [`${base}-fanart`, ...(solo ? ['fanart'] : [])]),
  }
}
