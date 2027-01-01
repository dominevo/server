import { z } from 'zod'
import type { IdentifyKind, LookupIds, MetadataProvider, ProviderMatch } from './metadata.js'
import { ProviderAuthError } from './metadata.js'
import { foldTitle } from './naming.js'
import { isHttp, text, yearOf } from './provider-text.js'
import type { RemoteFetch } from './remote-fetch.js'

export const TVDB_ID = 'tvdb'
const API = 'https://api4.thetvdb.com/v4'
/** Said once per scan, never with the key. */
export const TVDB_REJECTED = 'TheTVDB key rejected: check the API key in the settings'
/** Artwork type ids: series poster / background, movie poster / background. */
const ARTWORK: Readonly<Record<IdentifyKind, { poster: number; fanart: number }>> = {
  series: { poster: 2, fanart: 3 },
  movie: { poster: 14, fanart: 15 },
}
const MAX_EPISODE_PAGES = 50

/** The login answer; the bearer is read by name below, it is a response, not a setting. */
const LoginSchema = z.object({ data: z.record(z.string(), z.string()) })
const SearchSchema = z.object({
  data: z
    .array(
      z.object({
        tvdb_id: z.union([z.string(), z.number()]),
        name: z.string().nullish(),
        year: z.union([z.string(), z.number()]).nullish(),
      }),
    )
    .nullish(),
})
const RemoteIdSchema = z.object({
  id: z.union([z.string(), z.number()]),
  sourceName: z.string(),
})
const ExtendedSchema = z.object({
  data: z.object({
    id: z.number().int(),
    name: z.string().nullish(),
    year: z.union([z.string(), z.number()]).nullish(),
    firstAired: z.string().nullish(),
    overview: z.string().nullish(),
    image: z.string().nullish(),
    remoteIds: z.array(RemoteIdSchema).nullish(),
    artworks: z
      .array(
        z.object({
          image: z.string(),
          type: z.number().int(),
          score: z.number().nullish(),
        }),
      )
      .nullish(),
  }),
})
const RemoteSearchSchema = z.object({
  data: z
    .array(
      z.object({
        series: z.object({ id: z.number().int() }).nullish(),
        movie: z.object({ id: z.number().int() }).nullish(),
      }),
    )
    .nullish(),
})
const EpisodesSchema = z.object({
  data: z.object({
    episodes: z.array(
      z.object({
        seasonNumber: z.number().int(),
        number: z.number().int(),
        name: z.string().nullish(),
        overview: z.string().nullish(),
        image: z.string().nullish(),
        aired: z.string().nullish(),
      }),
    ),
  }),
  links: z.object({ next: z.number().int().nullish() }).nullish(),
})
type Extended = z.infer<typeof ExtendedSchema>['data']

export interface TvdbDeps {
  readonly fetch: RemoteFetch
  /** The installation's own TheTVDB v4 API key. Sent in a login body, never in a URL. */
  readonly apiKey: string
}

function bestArtwork(extended: Extended, type: number): string | null {
  const found = (extended.artworks ?? [])
    .filter((art) => art.type === type)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0]
  return found?.image ?? null
}

function remoteId(extended: Extended, source: RegExp): string | null {
  return extended.remoteIds?.find((entry) => source.test(entry.sourceName))?.id.toString() ?? null
}

/** TheTVDB v4: series and movies; a bearer token from the key is held for the provider's lifetime. */
export function createTvdbProvider(deps: TvdbDeps): MetadataProvider {
  let token: string | null = null

  const login = async (): Promise<string> => {
    try {
      const bytes = await deps.fetch(`${API}/login`, {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ apikey: deps.apiKey }),
      })
      const bearer = LoginSchema.parse(JSON.parse(bytes.toString('utf8'))).data['token']
      if (bearer === undefined) throw new Error('TheTVDB login answered without a bearer')
      token = bearer
      return bearer
    } catch (error) {
      if (isHttp(error, 401)) throw new ProviderAuthError(TVDB_REJECTED)
      throw error
    }
  }

  const call = async (path: string, query: Readonly<Record<string, string>> = {}) => {
    const params = new URLSearchParams(query).toString()
    const url = `${API}${path}${params === '' ? '' : `?${params}`}`
    const send = async (bearer: string): Promise<unknown> =>
      JSON.parse(
        (
          await deps.fetch(url, {
            headers: {
              Authorization: `Bearer ${bearer}`,
              Accept: 'application/json',
            },
          })
        ).toString('utf8'),
      )
    try {
      return await send(token ?? (await login()))
    } catch (error) {
      if (!isHttp(error, 401)) throw error
    }
    // The held token expired: log in once more, and a second refusal is the key.
    try {
      return await send(await login())
    } catch (error) {
      if (isHttp(error, 401)) throw new ProviderAuthError(TVDB_REJECTED)
      throw error
    }
  }

  /** Every episode of a series, as its pages list them. */
  const episodePages = async (
    seriesId: string,
  ): Promise<z.infer<typeof EpisodesSchema>['data']['episodes']> => {
    const out: z.infer<typeof EpisodesSchema>['data']['episodes'] = []
    let page: number | null = 0
    for (let guard = 0; page !== null && guard < MAX_EPISODE_PAGES; guard += 1) {
      const list: z.infer<typeof EpisodesSchema> = EpisodesSchema.parse(
        await call(`/series/${encodeURIComponent(seriesId)}/episodes/default`, {
          page: String(page),
        }),
      )
      out.push(...list.data.episodes)
      page = list.links?.next ?? null
    }
    return out
  }

  const extendedPath = (kind: IdentifyKind, id: number): string =>
    `/${kind === 'movie' ? 'movies' : 'series'}/${id}/extended`

  const detailsOf = async (kind: IdentifyKind, id: number): Promise<ProviderMatch | null> => {
    try {
      const { data } = ExtendedSchema.parse(await call(extendedPath(kind, id)))
      const imdb = remoteId(data, /imdb/i)
      const tmdb = remoteId(data, /themoviedb|tmdb/i)
      return {
        providerId: TVDB_ID,
        remoteId: String(data.id),
        title: data.name ?? '',
        year: yearOf(data.year) ?? yearOf(data.firstAired),
        overview: text(data.overview),
        tvdbId: data.id,
        tmdbId: tmdb === null || !/^\d+$/.test(tmdb) ? null : Number(tmdb),
        imdbId: imdb,
        poster: bestArtwork(data, ARTWORK[kind].poster) ?? text(data.image),
        fanart: bestArtwork(data, ARTWORK[kind].fanart),
      }
    } catch (error) {
      if (isHttp(error, 404)) return null
      throw error
    }
  }

  return {
    id: TVDB_ID,
    kinds: ['movie', 'series'],
    lookupBy: ['tvdbId', 'imdbId', 'tmdbId'],
    async identify(kind, title, year) {
      const found = SearchSchema.parse(
        await call('/search', {
          query: title,
          type: kind,
          ...(year === null ? {} : { year: String(year) }),
        }),
      )
      const exact = (found.data ?? []).filter(
        (entry) => foldTitle(entry.name ?? '') === foldTitle(title),
      )
      const sameYear = year === null ? [] : exact.filter((entry) => yearOf(entry.year) === year)
      const pool = sameYear.length > 0 ? sameYear : exact
      // Two equally good answers is a guess: leave the field to the next step.
      const ids = new Set(pool.map((entry) => Number(entry.tvdb_id)))
      const [id] = [...ids]
      return ids.size === 1 && id !== undefined && Number.isInteger(id) ? detailsOf(kind, id) : null
    },
    async lookup(kind, ids: LookupIds) {
      if (ids.tvdbId !== null) return detailsOf(kind, ids.tvdbId)
      const external = ids.imdbId ?? (ids.tmdbId === null ? null : String(ids.tmdbId))
      if (external === null) return null
      let found: z.infer<typeof RemoteSearchSchema>
      try {
        found = RemoteSearchSchema.parse(
          await call(`/search/remoteid/${encodeURIComponent(external)}`),
        )
      } catch (error) {
        // TheTVDB answers 404 for an id it has no record of: that is "nothing", not a failure.
        if (isHttp(error, 404)) return null
        throw error
      }
      const hit = (found.data ?? [])
        .map((entry) => (kind === 'movie' ? entry.movie : entry.series))
        .find((entry) => entry !== null && entry !== undefined)
      return hit === undefined || hit === null ? null : detailsOf(kind, hit.id)
    },
    async numbering(match) {
      const listed = await episodePages(match.remoteId)
      return {
        // TheTVDB is asked for its episodes only: a season with none listed is not seen here.
        seasons: [...new Set(listed.map(({ seasonNumber }) => seasonNumber))].map((season) => ({
          season,
          date: null,
          overview: null,
        })),
        episodes: listed.map((entry) => ({
          season: entry.seasonNumber,
          episode: entry.number,
          airDate: text(entry.aired),
        })),
      }
    },
    async episodes(match) {
      return (await episodePages(match.remoteId)).map((entry) => ({
        season: entry.seasonNumber,
        episode: entry.number,
        title: text(entry.name),
        overview: text(entry.overview),
        still: text(entry.image),
      }))
    },
  }
}
