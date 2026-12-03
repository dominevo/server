import { z } from 'zod'
import type { IdentifyKind, MetadataProvider, ProviderEpisode, ProviderMatch } from './metadata.js'
import { ProviderAuthError } from './metadata.js'
import { foldTitle } from './naming.js'
import { isHttp, text, yearOf } from './provider-text.js'
import type { RemoteFetch } from './remote-fetch.js'

export const OMDB_ID = 'omdb'
const API = 'https://www.omdbapi.com/'
/** Said once per scan, never with the key. */
export const OMDB_REJECTED = 'OMDb key rejected: check the API key in the settings'
const NOT_FOUND = /not found|incorrect imdb id|too many results/i
const MAX_SEASONS = 60

const AnswerSchema = z.object({ Response: z.string(), Error: z.string().nullish() }).passthrough()
const SearchSchema = z.object({
  Search: z
    .array(
      z.object({
        Title: z.string(),
        Year: z.string().nullish(),
        imdbID: z.string(),
      }),
    )
    .nullish(),
})
const TitleSchema = z.object({
  Title: z.string(),
  Year: z.string().nullish(),
  Plot: z.string().nullish(),
  Poster: z.string().nullish(),
  imdbID: z.string(),
  totalSeasons: z.string().nullish(),
})
const SeasonSchema = z.object({
  Episodes: z.array(z.object({ Title: z.string().nullish(), Episode: z.string() })),
})

export interface OmdbDeps {
  readonly fetch: RemoteFetch
  /**
   * The installation's own OMDb key. The API takes it only as a query parameter, so it IS in the
   * request URL: nothing here ever logs, throws or returns that URL.
   */
  readonly apiKey: string
}

/** "N/A" is OMDb's word for nothing. */
const field = (value: string | null | undefined): string | null => {
  const trimmed = text(value)
  return trimmed === null || trimmed === 'N/A' ? null : trimmed
}

/** OMDb: movies and series by IMDb id or exact title. */
export function createOmdbProvider(deps: OmdbDeps): MetadataProvider {
  /** The parsed answer, or null for "not found"; any failure message is scrubbed of the key and the URL. */
  const call = async (query: Readonly<Record<string, string>>): Promise<unknown> => {
    const params = new URLSearchParams({ ...query, apikey: deps.apiKey })
    let body: unknown
    try {
      body = JSON.parse((await deps.fetch(`${API}?${params.toString()}`)).toString('utf8'))
    } catch (error) {
      if (isHttp(error, 401)) throw new ProviderAuthError(OMDB_REJECTED)
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`OMDb request failed: ${reason.split(deps.apiKey).join('***')}`)
    }
    const answer = AnswerSchema.parse(body)
    if (answer.Response !== 'False') return body
    const message = answer.Error ?? ''
    if (/invalid api key|no api key/i.test(message)) throw new ProviderAuthError(OMDB_REJECTED)
    if (NOT_FOUND.test(message)) return null
    throw new Error(`OMDb answered: ${message.split(deps.apiKey).join('***') || 'an error'}`)
  }

  const byImdb = async (id: string): Promise<ProviderMatch | null> => {
    const body = await call({ i: id })
    if (body === null) return null
    const title = TitleSchema.parse(body)
    return {
      providerId: OMDB_ID,
      remoteId: title.imdbID,
      title: title.Title,
      year: yearOf(title.Year),
      overview: field(title.Plot),
      tvdbId: null,
      tmdbId: null,
      imdbId: title.imdbID,
      poster: field(title.Poster),
      fanart: null,
    }
  }

  return {
    id: OMDB_ID,
    kinds: ['movie', 'series'],
    lookupBy: ['imdbId'],
    async identify(kind: IdentifyKind, title, year) {
      const body = await call({
        s: title,
        type: kind,
        ...(year === null ? {} : { y: String(year) }),
      })
      if (body === null) return null
      const exact = (SearchSchema.parse(body).Search ?? []).filter(
        (entry) => foldTitle(entry.Title) === foldTitle(title),
      )
      const sameYear = year === null ? [] : exact.filter((entry) => yearOf(entry.Year) === year)
      const pool = sameYear.length > 0 ? sameYear : exact
      // Two equally good answers is a guess: leave the field to the next step.
      const [only] = pool
      return pool.length === 1 && only !== undefined ? byImdb(only.imdbID) : null
    },
    async lookup(_kind, ids) {
      return ids.imdbId === null ? null : byImdb(ids.imdbId)
    },
    async episodes(match) {
      const head = await call({ i: match.remoteId })
      if (head === null) return []
      const total = Number(field(TitleSchema.parse(head).totalSeasons) ?? 0)
      const out: ProviderEpisode[] = []
      for (let season = 1; season <= Math.min(total, MAX_SEASONS); season += 1) {
        const body = await call({ i: match.remoteId, Season: String(season) })
        if (body === null) continue
        for (const entry of SeasonSchema.parse(body).Episodes) {
          const episode = Number(entry.Episode)
          if (!Number.isInteger(episode)) continue
          out.push({
            season,
            episode,
            title: field(entry.Title),
            overview: null,
            still: null,
          })
        }
      }
      return out
    },
  }
}
