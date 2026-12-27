/**
 * Where to watch a title that is NOT in the library: TMDB search, minus what the library already
 * holds (by TMDB id), each hit annotated with the subscribed streaming services that offer it in the
 * operator's region. A link out only: nothing here plays or fetches media.
 */
import type { IScopedLogger, StreamingTitle } from '@dominevo/types'
import { z } from 'zod'
import { tmdbImage, tmdbLanguageOf, tmdbRegionOf, tmdbYearOf, type TmdbClient } from './tmdb.js'

/** How long a title's watch-provider answer is trusted: offers change slowly, TMDB asks for caching. */
export const WATCH_PROVIDERS_TTL_MS = 12 * 60 * 60 * 1000
/** The most watch-provider answers kept; the least recently used one goes first. */
export const WATCH_PROVIDERS_CACHE_MAX = 2000

/**
 * The search page of the services whose address is known, by TMDB provider id. An https address of
 * these services opens the installed app on a phone. A service not listed gets no button of its own.
 */
const SEARCH_URLS: Readonly<Record<number, string>> = {
  8: 'https://www.netflix.com/search?q=',
  9: 'https://www.primevideo.com/search?phrase=',
  119: 'https://www.primevideo.com/search?phrase=',
  337: 'https://www.disneyplus.com/search?q=',
}

/** The service's own search page for a title, `null` when the service is not known. */
export function serviceSearchUrl(providerId: number, title: string): string | null {
  const base = SEARCH_URLS[providerId]
  return base === undefined ? null : `${base}${encodeURIComponent(title)}`
}
const DEFAULT_LIMIT = 10

/** What the operator configured, read per call so a settings change applies at once. */
export interface StreamingConfig {
  /** The TMDB read token; empty when TMDB is off. */
  readonly token: string
  /** ISO 3166-1 alpha-2, or empty for "derive it from the language". */
  readonly region: string
  /** TMDB watch-provider ids the operator subscribes to. */
  readonly services: readonly number[]
}

/** The TMDB ids the library already holds, per kind. */
export interface LibraryTmdbIds {
  readonly series: ReadonlySet<number>
  readonly movie: ReadonlySet<number>
}

export interface StreamingSearchDeps {
  readonly config: () => Promise<StreamingConfig>
  /** The TMDB caller for a token and a TMDB language tag. */
  readonly client: (token: string, language: string) => TmdbClient
  readonly library: () => Promise<LibraryTmdbIds>
  /** The server's default language, used when the caller names none. */
  readonly defaultLanguage: () => string
  readonly logger: IScopedLogger
  readonly now: () => number
}

const SearchHitSchema = z.object({
  id: z.number().int(),
  title: z.string().nullish(),
  name: z.string().nullish(),
  release_date: z.string().nullish(),
  first_air_date: z.string().nullish(),
  poster_path: z.string().nullish(),
})
const SearchAnswerSchema = z.object({ results: z.array(SearchHitSchema) })
type SearchHit = z.infer<typeof SearchHitSchema>

const OfferSchema = z.object({
  provider_id: z.number().int(),
  provider_name: z.string(),
  logo_path: z.string().nullish(),
})
const RegionOffersSchema = z.object({
  link: z.string().nullish(),
  flatrate: z.array(OfferSchema).optional(),
})
const WatchProvidersAnswerSchema = z.object({
  results: z.record(z.string(), RegionOffersSchema).default({}),
})
type RegionOffers = z.infer<typeof RegionOffersSchema>

type StreamingKind = StreamingTitle['kind']

const segmentOf = (kind: StreamingKind): 'tv' | 'movie' => (kind === 'movie' ? 'movie' : 'tv')

/** An ISO 3166-1 alpha-2 code, upper-cased; `null` for anything else. */
function regionCode(raw: string): string | null {
  const code = raw.trim().toUpperCase()
  return /^[A-Z]{2}$/.test(code) ? code : null
}

/** The household's country: the one configured for "Where to watch", else that of the language. */
export function householdCountryOf(configured: string, language: string): string {
  return regionCode(configured) ?? tmdbRegionOf(language)
}

interface Hit {
  readonly kind: StreamingKind
  readonly hit: SearchHit
}

/** Alternate the two kinds in the order TMDB ranked them, so neither buries the other. */
function interleave(series: readonly Hit[], movies: readonly Hit[]): Hit[] {
  const out: Hit[] = []
  for (let i = 0; i < Math.max(series.length, movies.length); i++) {
    const s = series[i]
    const m = movies[i]
    if (s !== undefined) out.push(s)
    if (m !== undefined) out.push(m)
  }
  return out
}

export class StreamingSearch {
  private readonly cache = new Map<
    string,
    { readonly at: number; readonly offers: RegionOffers | null }
  >()
  private readonly inFlight = new Map<string, Promise<StreamingTitle[]>>()
  private warnedUnconfigured = false

  constructor(private readonly deps: StreamingSearchDeps) {}

  /** Identical searches asked while one is running share its answer. */
  async search(query: string, limit?: number, language?: string): Promise<StreamingTitle[]> {
    const config = await this.deps.config()
    if (config.token.trim() === '' || config.services.length === 0) {
      this.warnUnconfigured(config)
      return []
    }
    const key = JSON.stringify([
      query,
      limit ?? null,
      language ?? null,
      config.region,
      config.services,
    ])
    const running = this.inFlight.get(key)
    if (running !== undefined) return running
    const started = this.run(query, config, limit, language).finally(() => {
      this.inFlight.delete(key)
    })
    this.inFlight.set(key, started)
    return started
  }

  private async run(
    query: string,
    config: StreamingConfig,
    limit: number | undefined,
    language: string | undefined,
  ): Promise<StreamingTitle[]> {
    const shown = language ?? this.deps.defaultLanguage()
    const region = householdCountryOf(config.region, shown)
    const client = this.deps.client(config.token, tmdbLanguageOf(shown))
    let candidates: Hit[]
    try {
      const [found, inLibrary] = await Promise.all([this.find(client, query), this.deps.library()])
      candidates = interleave(found.series, found.movie)
        .filter(
          ({ kind, hit }) => !(kind === 'movie' ? inLibrary.movie : inLibrary.series).has(hit.id),
        )
        .slice(0, limit ?? DEFAULT_LIMIT)
    } catch (error) {
      // A failed search is a trace in the log and an empty answer: never an error toast, never silence.
      this.deps.logger.warn('streaming search failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return []
    }
    return Promise.all(
      candidates.map((candidate) => this.titleOf(client, candidate, region, config)),
    )
  }

  private warnUnconfigured(config: StreamingConfig): void {
    if (this.warnedUnconfigured) return
    this.warnedUnconfigured = true
    this.deps.logger.info(
      config.token.trim() === ''
        ? 'streaming search is off: no TMDB token configured'
        : 'streaming search is off: no streaming service selected',
    )
  }

  private async find(client: TmdbClient, query: string): Promise<{ series: Hit[]; movie: Hit[] }> {
    const ask = async (kind: StreamingKind): Promise<Hit[]> => {
      const answer = SearchAnswerSchema.parse(
        await client.call(`/search/${segmentOf(kind)}`, {
          query,
          include_adult: 'false',
        }),
      )
      return answer.results.map((hit) => ({ kind, hit }))
    }
    const [series, movie] = await Promise.all([ask('series'), ask('movie')])
    return { series, movie }
  }

  private async titleOf(
    client: TmdbClient,
    { kind, hit }: Hit,
    region: string,
    config: StreamingConfig,
  ): Promise<StreamingTitle> {
    const offers = await this.offersOf(client, kind, hit.id, region)
    const title = hit.title ?? hit.name ?? ''
    const subscribed =
      offers === undefined
        ? null
        : (offers?.flatrate ?? [])
            .filter((offer) => config.services.includes(offer.provider_id))
            .map((offer) => ({
              id: offer.provider_id,
              name: offer.provider_name,
              logoUrl: tmdbImage('w92', offer.logo_path),
              searchUrl: serviceSearchUrl(offer.provider_id, title),
            }))
    return {
      kind,
      tmdbId: hit.id,
      title,
      year: tmdbYearOf(hit.release_date ?? hit.first_air_date),
      posterUrl: tmdbImage('w185', hit.poster_path),
      providers: subscribed,
      watchLink: offers?.link ?? null,
    }
  }

  /**
   * The region's offers for a title, cached: `null` when TMDB lists none for the region, `undefined`
   * when the read failed (unknown, and not cached).
   */
  private async offersOf(
    client: TmdbClient,
    kind: StreamingKind,
    id: number,
    region: string,
  ): Promise<RegionOffers | null | undefined> {
    const key = `${kind}:${id}:${region}`
    const cached = this.cache.get(key)
    if (cached !== undefined && this.deps.now() - cached.at < WATCH_PROVIDERS_TTL_MS) {
      // Most recently used goes last, so the first key is the one to evict.
      this.cache.delete(key)
      this.cache.set(key, cached)
      return cached.offers
    }
    try {
      const answer = WatchProvidersAnswerSchema.parse(
        await client.call(`/${segmentOf(kind)}/${id}/watch/providers`),
      )
      const offers = answer.results[region] ?? null
      this.cache.delete(key)
      this.cache.set(key, { at: this.deps.now(), offers })
      const oldest = this.cache.keys().next()
      if (this.cache.size > WATCH_PROVIDERS_CACHE_MAX && oldest.done !== true)
        this.cache.delete(oldest.value)
      return offers
    } catch (error) {
      this.deps.logger.warn('watch providers unreadable', {
        meta: { kind, tmdbId: id, error: error instanceof Error ? error.message : String(error) },
      })
      return undefined
    }
  }
}
