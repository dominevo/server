import { z } from 'zod'
import type {
  IdentifyKind,
  ImageProvider,
  LookupIds,
  ProviderImages,
  ProviderPoster,
} from './metadata.js'
import { ProviderAuthError } from './metadata.js'
import { isHttp } from './provider-text.js'
import type { RemoteFetch } from './remote-fetch.js'

export const FANART_ID = 'fanart'
const API = 'https://webservice.fanart.tv/v3'
const DEFAULT_LANGUAGE = 'en'
/** Said once per scan, never with the key. */
export const FANART_REJECTED = 'Fanart.tv key rejected: check the API key in the settings'

const ArtSchema = z.array(
  z.object({
    url: z.string(),
    lang: z.string().nullish(),
    likes: z.union([z.string(), z.number()]).nullish(),
    season: z.string().nullish(),
  }),
)
const AnswerSchema = z.object({
  movieposter: ArtSchema.nullish(),
  moviebackground: ArtSchema.nullish(),
  tvposter: ArtSchema.nullish(),
  showbackground: ArtSchema.nullish(),
  seasonposter: ArtSchema.nullish(),
})

export interface FanartDeps {
  readonly fetch: RemoteFetch
  /** The installation's own Fanart.tv personal key. Sent as a header, never in a URL. */
  readonly apiKey: string
  /** A two-letter language; English when absent. */
  readonly language?: string
}

/** The item's language first, then English, then whatever is there; the most liked within each. */
function pick(art: z.infer<typeof ArtSchema> | null | undefined, language: string): string | null {
  const liked = (entry: { likes?: string | number | null | undefined }): number =>
    Number(entry.likes ?? 0)
  const sorted = [...(art ?? [])].sort((a, b) => liked(b) - liked(a))
  const of = (lang: string) => sorted.find((entry) => entry.lang === lang)
  return (of(language) ?? of(DEFAULT_LANGUAGE) ?? sorted[0])?.url ?? null
}

/** Fanart.tv: pictures only, for ids another step settled (movie by tmdb or imdb, series by tvdb). */
export function createFanartProvider(deps: FanartDeps): ImageProvider {
  const language = deps.language ?? DEFAULT_LANGUAGE
  const headers = { 'api-key': deps.apiKey, Accept: 'application/json' }
  const path = (kind: IdentifyKind, ids: LookupIds): string | null => {
    if (kind === 'movie') {
      const id = ids.tmdbId ?? ids.imdbId
      return id === null ? null : `/movies/${encodeURIComponent(String(id))}`
    }
    return ids.tvdbId === null ? null : `/tv/${ids.tvdbId}`
  }
  /** `null`: Fanart.tv holds nothing for this id. */
  const answerFor = async (where: string): Promise<z.infer<typeof AnswerSchema> | null> => {
    try {
      const bytes = await deps.fetch(`${API}${where}`, { headers })
      return AnswerSchema.parse(JSON.parse(bytes.toString('utf8')))
    } catch (error) {
      if (isHttp(error, 401) || isHttp(error, 403)) throw new ProviderAuthError(FANART_REJECTED)
      // Fanart.tv answers 404 for an id it holds nothing for: that is "nothing", not a failure.
      if (isHttp(error, 404)) return null
      throw error
    }
  }
  return {
    id: FANART_ID,
    kinds: ['movie', 'series'],
    lookupBy: ['tmdbId', 'imdbId', 'tvdbId'],
    async images(kind, ids): Promise<ProviderImages | null> {
      const where = path(kind, ids)
      if (where === null) return null
      const answer = await answerFor(where)
      if (answer === null) return null
      const poster = pick(kind === 'movie' ? answer.movieposter : answer.tvposter, language)
      const fanart = pick(
        kind === 'movie' ? answer.moviebackground : answer.showbackground,
        language,
      )
      return poster === null && fanart === null ? null : { poster, fanart }
    },
    async seasonPosters(tvdbId, season): Promise<readonly ProviderPoster[]> {
      const answer = await answerFor(`/tv/${tvdbId}`)
      return (answer?.seasonposter ?? [])
        .filter((art) => art.season === String(season))
        .map((art) => {
          const lang = art.lang ?? ''
          const textless = lang === '' || lang === '00'
          return { url: art.url, language: textless ? null : lang.toLowerCase(), textless }
        })
    },
  }
}
