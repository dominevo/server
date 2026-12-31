import { z } from 'zod'
import type { ArrSourceSettings } from './settings.js'

/**
 * `arr-source`: the catalogue half of the scan. The apps answer structure, the file path,
 * external ids and cover paths; the key travels in the `X-Api-Key` header only, never in a URL.
 */

export type ArrFetch = (url: string, apiKey: string) => Promise<unknown>

const ImageSchema = z.object({
  coverType: z.string(),
  url: z.string().nullish(),
})

const CommonSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  year: z.number().int().nullish(),
  overview: z.string().nullish(),
  tmdbId: z.number().int().nullish(),
  imdbId: z.string().nullish(),
  added: z.string().nullish(),
  images: z.array(ImageSchema).default([]),
})

const SeriesSchema = CommonSchema.extend({
  tvdbId: z.number().int().nullish(),
})
const MovieSchema = CommonSchema.extend({
  movieFile: z.object({ path: z.string() }).nullish(),
})
const EpisodeSchema = z.object({
  id: z.number().int(),
  title: z.string().nullish(),
  seasonNumber: z.number().int(),
  episodeNumber: z.number().int(),
  episodeFile: z.object({ path: z.string() }).nullish(),
  images: z.array(ImageSchema).default([]),
})

export interface ArrEpisode {
  readonly id: number
  readonly title: string
  readonly seasonNumber: number
  readonly episodeNumber: number
  readonly path: string | null
  /** The arr's own screenshot of the episode (a path on the arr's origin), or `null`. */
  readonly still: string | null
}

export interface ArrEntry {
  readonly id: number
  readonly title: string
  readonly year: number | null
  readonly overview: string | null
  readonly tvdbId: number | null
  readonly tmdbId: number | null
  readonly imdbId: string | null
  readonly addedAt: number | null
  readonly poster: string | null
  readonly fanart: string | null
}

export interface ArrSeries extends ArrEntry {
  readonly episodes: readonly ArrEpisode[]
}

export interface ArrMovie extends ArrEntry {
  readonly path: string | null
}

function coverOf(images: readonly z.infer<typeof ImageSchema>[], type: string): string | null {
  const url = images.find((image) => image.coverType === type)?.url
  return url === undefined || url === null || url === '' ? null : url
}

function timeOf(value: string | null | undefined): number | null {
  if (value === undefined || value === null) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

function entryOf(
  raw: z.infer<typeof CommonSchema> & { tvdbId?: number | null | undefined },
): ArrEntry {
  return {
    id: raw.id,
    title: raw.title,
    year: raw.year ?? null,
    overview: raw.overview ?? null,
    tvdbId: raw.tvdbId ?? null,
    tmdbId: raw.tmdbId ?? null,
    imdbId: raw.imdbId ?? null,
    addedAt: timeOf(raw.added),
    poster: coverOf(raw.images, 'poster'),
    fanart: coverOf(raw.images, 'fanart'),
  }
}

function api(source: ArrSourceSettings, path: string): string {
  return `${source.baseUrl}/api/v3/${path}`
}

/** Every series with its episodes. Throws when the app answers badly: a failed read must never prune (D49). */
export async function fetchArrSeries(
  source: ArrSourceSettings,
  get: ArrFetch,
  /** Read the episodes of these series only; every series when absent. */
  wanted: (seriesId: number) => boolean = () => true,
): Promise<ArrSeries[]> {
  const list = z
    .array(SeriesSchema)
    .parse(await get(api(source, 'series'), source.apiKey))
    .filter((raw) => wanted(raw.id))
  const out: ArrSeries[] = []
  for (const raw of list) {
    const episodes = z
      .array(EpisodeSchema)
      .parse(
        await get(
          api(source, `episode?seriesId=${raw.id}&includeEpisodeFile=true&includeImages=true`),
          source.apiKey,
        ),
      )
    out.push({
      ...entryOf(raw),
      episodes: episodes.map((episode) => ({
        id: episode.id,
        title: episode.title ?? '',
        seasonNumber: episode.seasonNumber,
        episodeNumber: episode.episodeNumber,
        path: episode.episodeFile?.path ?? null,
        still: coverOf(episode.images, 'screenshot'),
      })),
    })
  }
  return out
}

export async function fetchArrMovies(
  source: ArrSourceSettings,
  get: ArrFetch,
): Promise<ArrMovie[]> {
  const list = z.array(MovieSchema).parse(await get(api(source, 'movie'), source.apiKey))
  return list.map((raw) => ({
    ...entryOf(raw),
    path: raw.movieFile?.path ?? null,
  }))
}

const ARR_TIMEOUT_MS = 30_000

/** The real fetch: GET, JSON, the key in a header, a bounded time. */
export const httpArrFetch: ArrFetch = async (url, apiKey) => {
  const response = await fetch(url, {
    headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(ARR_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

const FollowSeriesSchema = z.object({
  title: z.string(),
  path: z.string().nullish(),
  year: z.number().int().nullish(),
  tvdbId: z.number().int().nullish(),
  tmdbId: z.number().int().nullish(),
  monitored: z.boolean().default(false),
  seasons: z
    .array(z.object({ seasonNumber: z.number().int(), monitored: z.boolean().default(false) }))
    .default([]),
})
const FollowMovieSchema = z.object({
  title: z.string(),
  path: z.string().nullish(),
  /** The movie's file: a movie folder may hold a whole collection, so a pin is keyed on the file. */
  movieFile: z.object({ path: z.string() }).nullish(),
  year: z.number().int().nullish(),
  tmdbId: z.number().int().nullish(),
  monitored: z.boolean().default(false),
})

export interface ArrMonitoredSeason {
  readonly seasonNumber: number
  readonly monitored: boolean
}

/** A series the app monitors, as the follow import reads it: ids and the per-season flags, no episodes. */
export interface ArrMonitoredSeries {
  readonly title: string
  readonly year: number | null
  readonly tvdbId: number | null
  readonly tmdbId: number | null
  /** The folder the app keeps the series in, as the app sees it. */
  readonly path: string | null
  /** The app's own flag: an unmonitored series is listed (it may still be on disk) but never followed. */
  readonly monitored: boolean
  readonly seasons: readonly ArrMonitoredSeason[]
}

export interface ArrMonitoredMovie {
  readonly title: string
  /** The movie file's path as the app sees it; `null` when the movie has no file. */
  readonly filePath: string | null
  readonly monitored: boolean
  readonly year: number | null
  readonly tmdbId: number | null
}

/** Every series the app lists, monitored or not. Throws when the app answers badly. */
export async function fetchAllSeries(
  source: ArrSourceSettings,
  get: ArrFetch,
): Promise<ArrMonitoredSeries[]> {
  const list = z.array(FollowSeriesSchema).parse(await get(api(source, 'series'), source.apiKey))
  return list.map((raw) => ({
    title: raw.title,
    year: raw.year ?? null,
    tvdbId: raw.tvdbId ?? null,
    tmdbId: raw.tmdbId ?? null,
    path: raw.path ?? null,
    monitored: raw.monitored,
    seasons: raw.seasons,
  }))
}

/** The series with `monitored: true`. Throws when the app answers badly: nothing is followed on a partial read. */
export async function fetchMonitoredSeries(
  source: ArrSourceSettings,
  get: ArrFetch,
): Promise<ArrMonitoredSeries[]> {
  return (await fetchAllSeries(source, get)).filter((entry) => entry.monitored)
}

/** Every movie the app lists, monitored or not. */
export async function fetchAllMovies(
  source: ArrSourceSettings,
  get: ArrFetch,
): Promise<ArrMonitoredMovie[]> {
  const list = z.array(FollowMovieSchema).parse(await get(api(source, 'movie'), source.apiKey))
  return list.map((raw) => ({
    title: raw.title,
    filePath: raw.movieFile?.path ?? null,
    monitored: raw.monitored,
    year: raw.year ?? null,
    tmdbId: raw.tmdbId ?? null,
  }))
}

/** The movies with `monitored: true`. */
export async function fetchMonitoredMovies(
  source: ArrSourceSettings,
  get: ArrFetch,
): Promise<ArrMonitoredMovie[]> {
  return (await fetchAllMovies(source, get)).filter((entry) => entry.monitored)
}
