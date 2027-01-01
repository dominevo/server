import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import { type ItemDetails } from './item-details.js'
import { languageKey } from './item-text.js'
import type {
  IdentifyKind,
  LookupIds,
  MetadataProvider,
  MovieDates,
  MovieFacts,
  ProviderEpisode,
  ProviderMatch,
  ProviderPoster,
  TranslationMap,
} from './metadata.js'
import { ProviderAuthError } from './metadata.js'
import { foldTitle } from './naming.js'
import type { PersonNames } from './person-names.js'
import { RateLimitedError, type RemoteFetch } from './remote-fetch.js'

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
/**
 * A list parsed per entry: an entry that does not parse is dropped and the rest kept, so one
 * malformed person never fails the whole response. (No logger reaches this module, so the drop is silent.)
 */
function lenientArray<T extends z.ZodType>(schema: T) {
  return z.array(z.unknown()).transform((items) => {
    const kept: z.infer<T>[] = []
    for (const item of items) {
      const parsed = schema.safeParse(item)
      if (parsed.success) kept.push(parsed.data)
    }
    return kept
  })
}
const PersonSchema = z.object({
  id: z.number().int(),
  name: z.string().nullish(),
  /** The name in the person's original script; the only alternative a credits payload carries. */
  original_name: z.string().nullish(),
  profile_path: z.string().nullish(),
})
/** A cast entry: a movie's `character`, a series' `roles[]` (aggregate credits), a guest star's `character`. */
const CastEntrySchema = PersonSchema.extend({
  character: z.string().nullish(),
  roles: z.array(z.object({ character: z.string().nullish() })).nullish(),
  order: z.number().int().nullish(),
})
/** A crew entry: a movie's `job`, a series' `jobs[]` (aggregate credits). */
const CrewEntrySchema = PersonSchema.extend({
  job: z.string().nullish(),
  jobs: z.array(z.object({ job: z.string().nullish() })).nullish(),
})
const CreditsSchema = z.object({
  cast: lenientArray(CastEntrySchema).nullish(),
  crew: lenientArray(CrewEntrySchema).nullish(),
})
/** `release_dates` (movie): per country, a list of releases that may carry a certification. */
const ReleaseDatesSchema = z.object({
  results: z.array(
    z.object({
      iso_3166_1: z.string(),
      release_dates: z.array(
        z.object({
          certification: z.string().nullish(),
          /** 1 premiere, 2 limited, 3 theatrical, 4 digital, 5 physical, 6 TV. */
          type: z.number().int().nullish(),
          release_date: z.string().nullish(),
        }),
      ),
    }),
  ),
})
/** `content_ratings` (series): one rating per country. */
const ContentRatingsSchema = z.object({
  results: z.array(z.object({ iso_3166_1: z.string(), rating: z.string().nullish() })),
})
/** `videos` (movie): trailers, teasers and clips on the sites that host them. */
const VideoSchema = z.object({
  site: z.string(),
  type: z.string(),
  key: z.string().regex(/^[\w-]{6,20}$/),
  official: z.boolean().nullish(),
  iso_639_1: z.string().nullish(),
})
const DetailsSchema = z.object({
  id: z.number().int(),
  title: z.string().nullish(),
  name: z.string().nullish(),
  release_date: z.string().nullish(),
  first_air_date: z.string().nullish(),
  /** A series: `Returning Series`, `In Production`, `Ended`, `Canceled`… */
  status: z.string().nullish(),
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
  seasons: z
    .array(
      z.object({
        season_number: z.number().int(),
        poster_path: z.string().nullish(),
        air_date: z.string().nullish(),
        overview: z.string().nullish(),
      }),
    )
    .nullish(),
  translations: TranslationsSchema.nullish(),
  genres: z.array(z.object({ name: z.string().nullish() })).nullish(),
  runtime: z.number().nullish(),
  episode_run_time: z.array(z.number()).nullish(),
  created_by: z.array(PersonSchema).nullish(),
  credits: CreditsSchema.nullish(),
  aggregate_credits: CreditsSchema.nullish(),
  release_dates: ReleaseDatesSchema.nullish(),
  content_ratings: ContentRatingsSchema.nullish(),
  videos: z.object({ results: lenientArray(VideoSchema) }).nullish(),
  belongs_to_collection: z
    .object({ id: z.number().int().positive(), name: z.string().nullish() })
    .nullish(),
})
const CollectionPartSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().nullish(),
  original_title: z.string().nullish(),
  release_date: z.string().nullish(),
  poster_path: z.string().nullish(),
  adult: z.boolean().nullish(),
  /** Bonus material, not a movie of its own. */
  video: z.boolean().nullish(),
})
const CollectionSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().nullish(),
  poster_path: z.string().nullish(),
  // Not lenient: a part that does not parse must not read as one that left the collection.
  parts: z.array(CollectionPartSchema),
})
const CollectionSearchSchema = z.object({
  results: lenientArray(CollectionSchema.omit({ parts: true })),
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
      air_date: z.string().nullish(),
      runtime: z.number().nullish(),
      guest_stars: lenientArray(CastEntrySchema).nullish(),
      crew: lenientArray(CrewEntrySchema).nullish(),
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
  /** The household's country (ISO 3166-1 alpha-2), for the dates of a movie; that of `language` when absent. */
  readonly country?: string
  /** A caller shared with other users of the same token (one pacing); built from `fetch` and `token` when absent. */
  readonly client?: TmdbClient
  /** The persisted Latin forms of non-Latin names; without it a name stays as the credit gives it. */
  readonly people?: PersonNames
  /** Says how many person records a details request asked for; never a name. */
  readonly logger?: IScopedLogger
  /** Waits; a spec swaps it. */
  readonly sleep?: (ms: number) => Promise<void>
  /** The clock of the request pacing; a spec swaps it. */
  readonly now?: () => number
}

/** At most 20 requests a second: a rescan that asks about thousands of items must not hammer the API. */
export const TMDB_MIN_INTERVAL_MS = 50
/** The longest a `Retry-After` is honoured; a longer ask gives the item up for this scan. */
export const TMDB_MAX_RETRY_WAIT_MS = 10_000
/** Waited when TMDB says 429 and names no time. */
const TMDB_DEFAULT_RETRY_WAIT_MS = 2_000

/** TMDB's tag for a content language: English keeps the region it was always asked in, Chinese is the simplified catalogue, others are sent bare. */
export function tmdbLanguageOf(language: string): string {
  if (language === 'en') return DEFAULT_LANGUAGE
  if (language === 'zh') return 'zh-CN'
  return language
}

export function tmdbYearOf(date: string | null | undefined): number | null {
  return yearOf(date)
}

function yearOf(date: string | null | undefined): number | null {
  const match = /^(\d{4})/.exec(date ?? '')
  return match?.[1] === undefined ? null : Number(match[1])
}

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/** A TMDB picture URL for a path in a size, `null` for no path. */
export function tmdbImage(size: string, path: string | null | undefined): string | null {
  return image(size, path)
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

/**
 * The region a rating is read for: the tag's own region (`pt-BR` is BR), else the likely region of
 * its language from CLDR (`it` is IT, `ja` is JP), US when neither is known.
 */
export function tmdbRegionOf(language: string): string {
  const tagged = /^[A-Za-z]{2,3}[-_]([A-Za-z]{2})$/.exec(language)?.[1]
  return (tagged ?? likelyRegionOf(languageKey(language)) ?? 'US').toUpperCase()
}

function likelyRegionOf(language: string | null | undefined): string | undefined {
  if (language === null || language === undefined || language === '') return undefined
  try {
    return new Intl.Locale(language).maximize().region
  } catch {
    return undefined
  }
}

const photoOf = (path: string | null | undefined): string | null => image('w185', path)
const positive = (value: number | null | undefined): number | null =>
  value !== null && value !== undefined && value > 0 ? Math.round(value) : null

const LATIN_LETTER = /\p{Script=Latin}/u
/** Whether a name has at least one Latin letter (a name in another script alone does not). */
const hasLatinLetters = (name: string): boolean => LATIN_LETTER.test(name)

/** A person's name, in Latin script when the payload offers it (`original_name`); never an extra call. */
function displayNameOf(entry: z.infer<typeof PersonSchema>): string | null {
  const name = text(entry.name)
  if (name === null || hasLatinLetters(name)) return name
  const original = text(entry.original_name)
  return original !== null && hasLatinLetters(original) ? original : name
}

/** A name written only in Latin letters plus the spaces, digits and punctuation around them. */
const LATIN_ONLY = /^[\p{Script=Latin}\p{Script=Common}\p{M}]+$/u
const isLatinName = (name: string): boolean => hasLatinLetters(name) && LATIN_ONLY.test(name)

const PersonAliasesSchema = z.object({ also_known_as: z.array(z.unknown()).nullish() })

/** The most non-Latin people one details request looks up, and how many run at once. */
export const PERSON_LOOKUPS_PER_REQUEST = 20
const PERSON_LOOKUP_CONCURRENCY = 4

const withNames = <P extends { readonly id: number; readonly name: string }>(
  people: readonly P[],
  names: ReadonlyMap<number, string>,
): P[] => people.map((person) => ({ ...person, name: names.get(person.id) ?? person.name }))

function personsOf(
  crew: readonly z.infer<typeof CrewEntrySchema>[] | null | undefined,
  jobs: readonly string[],
): ItemDetails['directors'] {
  const out: ItemDetails['directors'] = []
  for (const entry of crew ?? []) {
    const held = [entry.job, ...(entry.jobs ?? []).map((job) => job.job)]
    const name = displayNameOf(entry)
    if (
      name === null ||
      !held.some((job) => job !== null && job !== undefined && jobs.includes(job))
    )
      continue
    if (out.some((person) => person.id === entry.id)) continue
    out.push({ id: entry.id, name, photo: photoOf(entry.profile_path) })
  }
  return out
}

function castOf(
  cast: readonly z.infer<typeof CastEntrySchema>[] | null | undefined,
): ItemDetails['cast'] {
  const out: ItemDetails['cast'] = []
  for (const [index, entry] of (cast ?? []).entries()) {
    const name = displayNameOf(entry)
    if (name === null) continue
    out.push({
      id: entry.id,
      name,
      photo: photoOf(entry.profile_path),
      character: text(entry.character ?? entry.roles?.[0]?.character),
      order: entry.order ?? index,
    })
  }
  return out
}

/** The series statuses after which no episode comes. */
const ENDED_STATUSES = ['Ended', 'Canceled']
const DIRECTOR_JOBS = ['Director']
const WRITER_JOBS = ['Writer', 'Screenplay', 'Story', 'Teleplay']

/** The region whose rating stands in when the requested one has none. */
const FALLBACK_RATING_REGION = 'US'

/** The age rating of one region, from a series' content ratings or a movie's release dates. */
function ratingFor(details: Details, region: string): string | null {
  return (
    text(details.content_ratings?.results.find((entry) => entry.iso_3166_1 === region)?.rating) ??
    details.release_dates?.results
      .find((entry) => entry.iso_3166_1 === region)
      ?.release_dates.map((release) => text(release.certification))
      .find((value) => value !== null) ??
    null
  )
}

/** The country whose rating is read: `region`, else the one that stands in; `undefined` without either. */
function ratedIn(details: Details, region: string): string | undefined {
  return [region, FALLBACK_RATING_REGION].find((at) => ratingFor(details, at) !== null)
}

/** The trailer to offer: in the asked language, else in English, else any; an official one first. */
function trailerOf(details: Details, language: string): string | null {
  const asked = language.slice(0, 2).toLowerCase()
  const rank = (video: z.infer<typeof VideoSchema>): number =>
    (video.iso_639_1 === asked ? 0 : video.iso_639_1 === 'en' ? 2 : 4) +
    (video.official === true ? 0 : 1)
  return (
    (details.videos?.results ?? [])
      .filter((video) => video.site === 'YouTube' && video.type === 'Trailer')
      .toSorted((a, b) => rank(a) - rank(b))[0]?.key ?? null
  )
}

/** Genres, runtime, rating, crew and cast of a details answer, all from the one call (`append_to_response`). */
function itemDetailsOf(
  details: Details,
  kind: IdentifyKind,
  language: string,
  region: string,
): ItemDetails {
  const credits = details.credits ?? details.aggregate_credits
  const names = (details.genres ?? []).flatMap((genre) => {
    const name = text(genre.name)
    return name === null ? [] : [name]
  })
  const key = languageKey(language)
  const country = ratedIn(details, region)
  return {
    genres: key === undefined || names.length === 0 ? {} : { [key]: names },
    runtimeMinutes: positive(details.runtime ?? details.episode_run_time?.[0]),
    certification: country === undefined ? null : ratingFor(details, country),
    ...(country === undefined ? {} : { certificationCountry: country }),
    creators: (details.created_by ?? []).flatMap((entry) => {
      const name = displayNameOf(entry)
      return name === null ? [] : [{ id: entry.id, name, photo: photoOf(entry.profile_path) }]
    }),
    directors: personsOf(credits?.crew, DIRECTOR_JOBS),
    writers: personsOf(credits?.crew, WRITER_JOBS),
    cast: castOf(credits?.cast),
    guestStars: [],
    ...(kind === 'movie' ? { trailer: trailerOf(details, language) } : {}),
  }
}

/** A title compared by its words: every run of non-letters and non-digits is one space (`Fate/Grand Order: X` = `Fate+Grand Order -X`). */
export const wordsOf = (title: string): string =>
  foldTitle(title)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const nameOf = (entry: SearchResult): string => entry.title ?? entry.name ?? ''
const yearIn = (entry: SearchResult): number | null =>
  yearOf(entry.release_date ?? entry.first_air_date)

/** The paced, authenticated TMDB caller: one per token, so the request spacing is shared by every user of it. */
export interface TmdbClient {
  /** The TMDB language tag every call asks in. */
  readonly language: string
  call(path: string, query?: Readonly<Record<string, string>>): Promise<unknown>
  /** The same caller (same token, same pacing) asking in another language. */
  withLanguage(language: string): TmdbClient
}

/** The TMDB caller: 20 requests a second at most, one bounded wait on a 429, a 401 named once. */
export function createTmdbClient(deps: TmdbDeps): TmdbClient {
  const headers = {
    Authorization: `Bearer ${deps.token}`,
    Accept: 'application/json',
  }

  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  const clock = deps.now ?? Date.now
  let nextSlot = 0
  /** Reserve the next request slot, 50 ms after the previous one, and wait for it. */
  const pace = async (): Promise<void> => {
    const slot = Math.max(clock(), nextSlot)
    nextSlot = slot + TMDB_MIN_INTERVAL_MS
    const wait = slot - clock()
    if (wait > 0) await sleep(wait)
  }

  const get = async (url: string): Promise<Buffer> => {
    await pace()
    try {
      return await deps.fetch(url, { headers })
    } catch (error) {
      if (!(error instanceof RateLimitedError)) throw error
      const wait = error.retryAfterMs ?? TMDB_DEFAULT_RETRY_WAIT_MS
      // A bounded wait, once. A longer ask, or a second 429, fails the call: the item keeps its data.
      if (wait > TMDB_MAX_RETRY_WAIT_MS) throw error
      await sleep(wait)
      await pace()
      return deps.fetch(url, { headers })
    }
  }

  const view = (language: string): TmdbClient => ({
    language,
    withLanguage: view,
    call: async (path, query = {}) => {
      // Empty: no language at all, which is how a picture list answers every language.
      const params = new URLSearchParams(language === '' ? query : { ...query, language })
      try {
        const bytes = await get(`${API}${path}?${params.toString()}`)
        return JSON.parse(bytes.toString('utf8'))
      } catch (error) {
        if (error instanceof Error && /\b401\b/.test(error.message)) {
          throw new ProviderAuthError(TMDB_REJECTED)
        }
        throw error
      }
    },
  })

  return view(deps.language ?? DEFAULT_LANGUAGE)
}

/** The `YYYY-MM-DD` air date of an episode, left out (not `null`) when TMDB gives none, so a list read before the field existed is unchanged. */
function airDateOf(raw: string | null | undefined): {
  readonly airDate?: string
} {
  const day = text(raw)
  return day !== null && /^\d{4}-\d{2}-\d{2}$/.test(day) ? { airDate: day } : {}
}

const SeasonImagesSchema = z.object({
  posters: z
    .array(
      z.object({
        file_path: z.string(),
        iso_639_1: z.string().nullish(),
        vote_average: z.number().nullish(),
      }),
    )
    .nullish(),
})

/** Every poster TMDB holds for one season, in every language, best voted first. */
export async function tmdbSeasonPosters(
  client: TmdbClient,
  tmdbId: number,
  season: number,
): Promise<readonly ProviderPoster[]> {
  const answer = SeasonImagesSchema.parse(
    await client.withLanguage('').call(`/tv/${tmdbId}/season/${season}/images`),
  )
  return [...(answer.posters ?? [])]
    .toSorted((a, b) => (b.vote_average ?? 0) - (a.vote_average ?? 0))
    .flatMap((poster) => {
      const url = image('w500', poster.file_path)
      const language = poster.iso_639_1?.toLowerCase() || null
      return url === null ? [] : [{ url, language, textless: language === null }]
    })
}

/** The season posters a series answer lists (no extra request); absent when it lists none. */
function seasonPostersOf(
  details: Details,
  kind: IdentifyKind,
): { readonly seasonPosters?: Record<string, string> } {
  const posters: Record<string, string> = {}
  for (const season of details.seasons ?? []) {
    const url = image('w500', season.poster_path)
    if (url !== null) posters[String(season.season_number)] = url
  }
  // A series answer always names the map, empty included: that is how a cached match says "asked already".
  return kind === 'movie' ? {} : { seasonPosters: posters }
}

type CountryReleases = z.infer<typeof ReleaseDatesSchema>['results'][number]

const RELEASE = { limited: 2, theatrical: 3, digital: 4, physical: 5, tv: 6 } as const

const dayIn = (date: string | null | undefined): string | null =>
  /^\d{4}-\d{2}-\d{2}/.exec(date ?? '')?.[0] ?? null

function earliest(
  countries: readonly CountryReleases[],
  ...types: readonly number[]
): string | null {
  const days = countries
    .flatMap((country) => country.release_dates)
    .flatMap(({ type, release_date: date }) => {
      const day = dayIn(date)
      return day !== null && types.some((wanted) => wanted === type) ? [day] : []
    })
  return days.toSorted()[0] ?? null
}

/**
 * When a movie comes out, first in the household's country and else in any. At home: the earliest digital
 * or physical release. In cinemas: the theatrical one, else a limited one; a premiere is for few. TMDB's own
 * date is the first of ANY kind, so it stands for the cinema only when no release says it is another.
 */
function movieDatesOf(details: Details, country: string): MovieDates {
  const all = details.release_dates?.results ?? []
  const here = all.filter((entry) => entry.iso_3166_1 === country)
  const atHome = [RELEASE.digital, RELEASE.physical]
  const inCinemas =
    earliest(here, RELEASE.theatrical) ??
    earliest(here, RELEASE.limited) ??
    earliest(all, RELEASE.theatrical) ??
    earliest(all, RELEASE.limited)
  const isElsewhere = earliest(all, ...atHome, RELEASE.tv) !== null
  return {
    homeDate: earliest(here, ...atHome) ?? earliest(all, ...atHome),
    cinemaDate: inCinemas ?? (isElsewhere ? null : dayIn(details.release_date)),
  }
}

/** The rating, by the rule of {@link itemDetailsOf}, and the collection of a movie answer. */
function movieFactsOf(details: Details, region: string): MovieFacts {
  const country = ratedIn(details, region)
  const collection = details.belongs_to_collection ?? null
  return {
    certification: country === undefined ? null : ratingFor(details, country),
    certificationCountry: country ?? null,
    collection:
      collection === null
        ? null
        : { id: collection.id, name: text(collection.name) ?? `#${String(collection.id)}` },
  }
}

const isNotFound = (error: unknown): boolean =>
  error instanceof Error && /\b404\b/.test(error.message)

/** TMDB: movies and series, with the installation's own read token. All calls go through the shared remote fetch. */
export function createTmdbProvider(deps: TmdbDeps): MetadataProvider {
  const { language, call } = (deps.client ?? createTmdbClient(deps)).withLanguage(
    deps.language ?? DEFAULT_LANGUAGE,
  )
  const region = tmdbRegionOf(language)
  const segment = (kind: IdentifyKind): 'movie' | 'tv' => (kind === 'movie' ? 'movie' : 'tv')

  const matchOf = (details: Details, kind: IdentifyKind): ProviderMatch => ({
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
    ...seasonPostersOf(details, kind),
    translations: translationsOf(details),
    details: itemDetailsOf(details, kind, language, region),
  })

  /** Person lookups in flight, so two details requests that share a person ask TMDB once. */
  const pending = new Map<number, Promise<{ readonly latin: string | null } | null>>()
  /** The Latin form of one person (`latin: null` = TMDB knows none); `null` when the lookup failed. */
  const personLatin = (id: number): Promise<{ readonly latin: string | null } | null> => {
    const running = pending.get(id)
    if (running !== undefined) return running
    const lookup = (async () => {
      try {
        const record = PersonAliasesSchema.parse(await call(`/person/${id}`))
        const latin = (record.also_known_as ?? []).flatMap((alias) => {
          const trimmed = typeof alias === 'string' ? alias.trim() : ''
          return trimmed !== '' && isLatinName(trimmed) ? [trimmed] : []
        })[0]
        return { latin: latin ?? null }
      } catch (error) {
        // TMDB answers 404 for a person it does not know: that is "no Latin form". Anything else retries later.
        return error instanceof Error && /\b404\b/.test(error.message) ? { latin: null } : null
      } finally {
        pending.delete(id)
      }
    })()
    pending.set(id, lookup)
    return lookup
  }

  /** Replaces a name in another script with its Latin form from the person record, asked once per person. */
  const latinNamesIn = async (details: ItemDetails): Promise<ItemDetails> => {
    const store = deps.people
    if (store === undefined) return details
    const billed = [
      ...details.creators,
      ...details.directors,
      ...details.writers,
      ...details.cast.toSorted((a, b) => a.order - b.order),
    ]
    const wanted = new Map<number, string>()
    for (const person of billed)
      if (!hasLatinLetters(person.name)) wanted.set(person.id, person.name)
    if (wanted.size === 0) return details
    const names = new Map<number, string>()
    const learned = new Map<number, string | null>()
    const toAsk: number[] = []
    let cached = 0
    for (const id of wanted.keys()) {
      const known = await store.known(id)
      if (known === undefined) toAsk.push(id)
      else {
        cached += 1
        if (known !== null) names.set(id, known)
      }
    }
    const asked = toAsk.slice(0, PERSON_LOOKUPS_PER_REQUEST)
    let failed = 0
    const ask = async (id: number): Promise<void> => {
      const answer = await personLatin(id)
      if (answer === null) failed += 1
      else {
        learned.set(id, answer.latin)
        if (answer.latin !== null) names.set(id, answer.latin)
      }
    }
    for (let at = 0; at < asked.length; at += PERSON_LOOKUP_CONCURRENCY) {
      await Promise.all(asked.slice(at, at + PERSON_LOOKUP_CONCURRENCY).map(ask))
    }
    try {
      await store.remember(learned)
    } catch (error) {
      deps.logger?.warn('person names could not be saved: they are asked for again', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
    }
    deps.logger?.debug(
      `tmdb person names: looked up ${asked.length}, cached ${cached}, failed ${failed}, over the cap ${toAsk.length - asked.length}`,
    )
    if (names.size === 0) return details
    return {
      ...details,
      creators: withNames(details.creators, names),
      directors: withNames(details.directors, names),
      writers: withNames(details.writers, names),
      cast: withNames(details.cast, names),
    }
  }

  const movieDates = async (match: ProviderMatch): Promise<MovieDates> => {
    const details = DetailsSchema.parse(
      await call(`/movie/${encodeURIComponent(match.remoteId)}`, {
        append_to_response: 'release_dates',
      }),
    )
    return {
      ...movieDatesOf(details, deps.country ?? region),
      facts: movieFactsOf(details, region),
    }
  }

  const detailsOf = async (kind: IdentifyKind, id: number): Promise<ProviderMatch | null> => {
    try {
      const details = DetailsSchema.parse(
        await call(
          `/${segment(kind)}/${id}`,
          kind === 'movie'
            ? {
                append_to_response: 'external_ids,translations,credits,release_dates,videos',
                // Without it the videos of the asked language only: a film with none in it would have no trailer.
                include_video_language: `${language.slice(0, 2).toLowerCase()},en,null`,
              }
            : {
                append_to_response: 'external_ids,translations,aggregate_credits,content_ratings',
              },
        ),
      )
      const match = matchOf(details, kind)
      const own = match.details
      if (own === undefined) return match
      try {
        return { ...match, details: await latinNamesIn(own) }
      } catch (error) {
        // The credit names are already a fine answer: a store that cannot be read costs only the Latin forms.
        deps.logger?.warn('person names could not be read: the credit names stand', {
          meta: { error: error instanceof Error ? error.message : String(error) },
        })
        return match
      }
    } catch (error) {
      // TMDB answers 404 for an id it does not know: that is "nothing", not a failure.
      if (error instanceof Error && /\b404\b/.test(error.message)) return null
      throw error
    }
  }

  return {
    id: TMDB_ID,
    translates: true,
    providesDetails: true,
    providesSeasonPosters: true,
    providesTrailers: true,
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
      const exact = found.results.filter((entry) => wordsOf(nameOf(entry)) === wordsOf(title))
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
    movieDates,
    async collection(id) {
      let answer: unknown
      try {
        answer = await call(`/collection/${String(id)}`)
      } catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
      const found = CollectionSchema.parse(answer)
      return {
        id: found.id,
        name: text(found.name) ?? `#${String(found.id)}`,
        poster: image('w500', found.poster_path),
        parts: found.parts.flatMap((part) =>
          part.adult === true || part.video === true
            ? []
            : [
                {
                  tmdbId: part.id,
                  title: text(part.title) ?? text(part.original_title) ?? `#${String(part.id)}`,
                  releaseDate: dayIn(part.release_date),
                  poster: image('w500', part.poster_path),
                },
              ],
        ),
      }
    },
    async searchCollections(term) {
      const found = CollectionSearchSchema.parse(
        await call('/search/collection', { query: term, include_adult: 'false' }),
      )
      return found.results.map(({ id, name, poster_path: poster }) => ({
        id,
        name: text(name) ?? `#${String(id)}`,
        poster: image('w185', poster),
      }))
    },
    async seriesOutlook(match) {
      const show = DetailsSchema.parse(await call(`/tv/${encodeURIComponent(match.remoteId)}`))
      const status = text(show.status)
      return {
        ended: status === null ? null : ENDED_STATUSES.includes(status),
        poster: image('w500', show.poster_path),
        ...(show.seasons === null || show.seasons === undefined
          ? {}
          : {
              seasons: show.seasons.map((entry) => ({
                season: entry.season_number,
                date: text(entry.air_date),
                overview: text(entry.overview),
              })),
            }),
      }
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
            ...airDateOf(entry.air_date),
            details: {
              genres: {},
              runtimeMinutes: positive(entry.runtime),
              certification: null,
              creators: [],
              directors: personsOf(entry.crew, DIRECTOR_JOBS),
              writers: personsOf(entry.crew, WRITER_JOBS),
              cast: [],
              guestStars: castOf(entry.guest_stars),
            },
          })
        }
      }
      return out
    },
  }
}
