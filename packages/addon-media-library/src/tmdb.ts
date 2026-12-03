import { z } from 'zod'
import type {
  IdentifyKind,
  LookupIds,
  MetadataProvider,
  ProviderEpisode,
  ProviderMatch,
  TranslationMap,
} from './metadata.js'
import { ProviderAuthError } from './metadata.js'
import { foldTitle } from './naming.js'
import type { RemoteFetch } from './remote-fetch.js'

export const TMDB_ID = 'tmdb'
const API = 'https://api.themoviedb.org/3'
const IMAGES = 'https://image.tmdb.org/t/p'
const DEFAULT_LANGUAGE = 'en-US'
/** Said once per scan, never with the token. */
export const TMDB_REJECTED = 'TMDB token rejected: check the API Read Access Token in the settings'

const ResultSchema = z.object({
  id: z.number().int(),
  title: z.string().nullish(),
  name: z.string().nullish(),
  release_date: z.string().nullish(),
  first_air_date: z.string().nullish(),
})
const SearchSchema = z.object({ results: z.array(ResultSchema) })
/** `append_to_response=translations`: one entry per language TMDB holds, `data` carries the text. */
const TranslationsSchema = z.object({
  translations: z.array(
    z.object({
      iso_639_1: z.string(),
      data: z
        .object({
          title: z.string().nullish(),
          name: z.string().nullish(),
          overview: z.string().nullish(),
        })
        .nullish(),
    }),
  ),
})
const DetailsSchema = z.object({
  id: z.number().int(),
  title: z.string().nullish(),
  name: z.string().nullish(),
  release_date: z.string().nullish(),
  first_air_date: z.string().nullish(),
  overview: z.string().nullish(),
  poster_path: z.string().nullish(),
  backdrop_path: z.string().nullish(),
  imdb_id: z.string().nullish(),
  external_ids: z
    .object({
      imdb_id: z.string().nullish(),
      tvdb_id: z.number().int().nullish(),
    })
    .nullish(),
  seasons: z.array(z.object({ season_number: z.number().int() })).nullish(),
  translations: TranslationsSchema.nullish(),
})
const FindSchema = z.object({
  movie_results: z.array(z.object({ id: z.number().int() })).default([]),
  tv_results: z.array(z.object({ id: z.number().int() })).default([]),
})
const SeasonSchema = z.object({
  episodes: z.array(
    z.object({
      season_number: z.number().int(),
      episode_number: z.number().int(),
      name: z.string().nullish(),
      overview: z.string().nullish(),
      still_path: z.string().nullish(),
    }),
  ),
})
type Details = z.infer<typeof DetailsSchema>
type SearchResult = z.infer<typeof ResultSchema>

export interface TmdbDeps {
  readonly fetch: RemoteFetch
  /** The installation's own "API Read Access Token". Sent as a header, never in a URL. */
  readonly token: string
  /**
   * A TMDB language tag for the base text (the server's default language); English when absent. Every
   * other language arrives with the same details call as `translations`. Episodes are asked only in
   * this language: a season answer is not translated per episode.
   */
  readonly language?: string
}

/** TMDB's tag for a content language: English keeps the region it was always asked in, Chinese is the simplified catalogue, others are sent bare. */
export function tmdbLanguageOf(language: string): string {
  if (language === 'en') return DEFAULT_LANGUAGE
  if (language === 'zh') return 'zh-CN'
  return language
}

function yearOf(date: string | null | undefined): number | null {
  const match = /^(\d{4})/.exec(date ?? '')
  return match?.[1] === undefined ? null : Number(match[1])
}

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

function image(size: string, path: string | null | undefined): string | null {
  return path === null || path === undefined || !path.startsWith('/')
    ? null
    : `${IMAGES}/${size}${path}`
}

/**
 * The per-language text of a details answer, keyed by TMDB's language tag (`iso_639_1`, lower-cased).
 * A language that holds neither a title nor an overview is left out; a regional variant of a language
 * already seen (`pt-BR` after `pt-PT`) never replaces the first.
 */
function translationsOf(details: Details): TranslationMap {
  const out: Record<string, { title: string | null; overview: string | null }> = {}
  for (const entry of details.translations?.translations ?? []) {
    const tag = entry.iso_639_1.trim().toLowerCase()
    const title = text(entry.data?.title ?? entry.data?.name)
    const overview = text(entry.data?.overview)
    if (tag === '' || out[tag] !== undefined || (title === null && overview === null)) continue
    out[tag] = { title, overview }
  }
  return out
}

const nameOf = (entry: SearchResult): string => entry.title ?? entry.name ?? ''
const yearIn = (entry: SearchResult): number | null =>
  yearOf(entry.release_date ?? entry.first_air_date)

/** TMDB: movies and series, with the installation's own read token. All calls go through the shared remote fetch. */
export function createTmdbProvider(deps: TmdbDeps): MetadataProvider {
  const language = deps.language ?? DEFAULT_LANGUAGE
  const headers = {
    Authorization: `Bearer ${deps.token}`,
    Accept: 'application/json',
  }
  const segment = (kind: IdentifyKind): 'movie' | 'tv' => (kind === 'movie' ? 'movie' : 'tv')

  const call = async (
    path: string,
    query: Readonly<Record<string, string>> = {},
  ): Promise<unknown> => {
    const params = new URLSearchParams({ ...query, language })
    try {
      const bytes = await deps.fetch(`${API}${path}?${params.toString()}`, {
        headers,
      })
      return JSON.parse(bytes.toString('utf8'))
    } catch (error) {
      if (error instanceof Error && /\b401\b/.test(error.message)) {
        throw new ProviderAuthError(TMDB_REJECTED)
      }
      throw error
    }
  }

  const matchOf = (details: Details): ProviderMatch => ({
    providerId: TMDB_ID,
    remoteId: String(details.id),
    title: details.title ?? details.name ?? '',
    year: yearOf(details.release_date ?? details.first_air_date),
    overview: text(details.overview),
    tvdbId: details.external_ids?.tvdb_id ?? null,
    tmdbId: details.id,
    imdbId: text(details.external_ids?.imdb_id) ?? text(details.imdb_id),
    poster: image('w500', details.poster_path),
    fanart: image('w1280', details.backdrop_path),
    translations: translationsOf(details),
  })

  const detailsOf = async (kind: IdentifyKind, id: number): Promise<ProviderMatch | null> => {
    try {
      const details = DetailsSchema.parse(
        await call(`/${segment(kind)}/${id}`, {
          append_to_response: 'external_ids,translations',
        }),
      )
      return matchOf(details)
    } catch (error) {
      // TMDB answers 404 for an id it does not know: that is "nothing", not a failure.
      if (error instanceof Error && /\b404\b/.test(error.message)) return null
      throw error
    }
  }

  return {
    id: TMDB_ID,
    translates: true,
    kinds: ['movie', 'series'],
    lookupBy: ['tmdbId', 'imdbId', 'tvdbId'],
    async identify(kind, title, year) {
      const found = SearchSchema.parse(
        await call(`/search/${segment(kind)}`, {
          query: title,
          include_adult: 'false',
          ...(year === null
            ? {}
            : kind === 'movie'
              ? { year: String(year) }
              : { first_air_date_year: String(year) }),
        }),
      )
      // Only a result named exactly like the title is trusted: a looser top hit is a guess.
      const exact = found.results.filter((entry) => foldTitle(nameOf(entry)) === foldTitle(title))
      const sameYear = year === null ? undefined : exact.find((entry) => yearIn(entry) === year)
      const hit = sameYear ?? exact[0]
      return hit === undefined ? null : detailsOf(kind, hit.id)
    },
    async lookup(kind: IdentifyKind, ids: LookupIds) {
      if (ids.tmdbId !== null) return detailsOf(kind, ids.tmdbId)
      const external =
        ids.imdbId !== null
          ? { source: 'imdb_id', value: ids.imdbId }
          : ids.tvdbId !== null
            ? { source: 'tvdb_id', value: String(ids.tvdbId) }
            : null
      if (external === null) return null
      const found = FindSchema.parse(
        await call(`/find/${encodeURIComponent(external.value)}`, {
          external_source: external.source,
        }),
      )
      const id = (kind === 'movie' ? found.movie_results : found.tv_results)[0]?.id
      return id === undefined ? null : detailsOf(kind, id)
    },
    async episodes(match) {
      // Asked in the server's default language only: a season answer carries no per-episode translations.
      const base = `/tv/${encodeURIComponent(match.remoteId)}`
      const show = DetailsSchema.parse(await call(base))
      const out: ProviderEpisode[] = []
      for (const season of show.seasons ?? []) {
        const list = SeasonSchema.parse(await call(`${base}/season/${season.season_number}`))
        for (const entry of list.episodes) {
          out.push({
            season: entry.season_number,
            episode: entry.episode_number,
            title: text(entry.name),
            overview: text(entry.overview),
            still: image('w300', entry.still_path),
          })
        }
      }
      return out
    },
  }
}
