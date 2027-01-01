import { z } from 'zod'
import { ItemDetailsSchema } from './item-details.js'

/** What a provider may be asked about: a series or a movie, by title and year. */
export type IdentifyKind = 'series' | 'movie'

/**
 * One language's text of an item: either field may be absent (a provider can translate the title and
 * not the overview, or the reverse). The language is the provider's own tag, lower-cased (`it`, `pt`).
 */
export const TextTranslationSchema = z.object({
  title: z.string().nullable(),
  overview: z.string().nullable(),
})
export type TextTranslation = z.infer<typeof TextTranslationSchema>

/** Translations by language tag. Absent means "never asked"; `{}` means "asked, none held". */
export const TranslationMapSchema = z.record(z.string(), TextTranslationSchema)
export type TranslationMap = z.infer<typeof TranslationMapSchema>

export const ProviderMatchSchema = z.object({
  providerId: z.string(),
  /** The provider's own id of the match, used to ask for its episodes. */
  remoteId: z.string(),
  title: z.string(),
  year: z.number().int().nullable(),
  overview: z.string().nullable(),
  tvdbId: z.number().int().nullable(),
  tmdbId: z.number().int().nullable(),
  imdbId: z.string().nullable(),
  poster: z.string().nullable(),
  fanart: z.string().nullable(),
  /** A series match: the poster of each season by number, for the seasons the provider has one for. */
  seasonPosters: z.record(z.string(), z.string()).optional(),
  /** The title and overview in other languages, when the provider answered them with the match. */
  translations: TranslationMapSchema.optional(),
  /** Genres, rating, crew and cast, answered with the match. Absent from a match cached before they were kept. */
  details: ItemDetailsSchema.optional(),
})
export type ProviderMatch = z.infer<typeof ProviderMatchSchema>

export const ProviderEpisodeSchema = z.object({
  season: z.number().int(),
  episode: z.number().int(),
  title: z.string().nullable(),
  overview: z.string().nullable(),
  still: z.string().nullable(),
  /** `YYYY-MM-DD`; absent when the provider gives none (and from a list cached before it was kept). */
  airDate: z.string().optional(),
  /** The episode's own runtime, crew and guest stars, read from the season answer. Absent from a list cached before they were kept. */
  details: ItemDetailsSchema.optional(),
})
export type ProviderEpisode = z.infer<typeof ProviderEpisodeSchema>

/** The ids a provider can be asked for directly (a pin, the arr app, a sidecar file). */
export type LookupKey = 'tvdbId' | 'imdbId' | 'tmdbId'
export interface LookupIds {
  readonly tvdbId: number | null
  readonly imdbId: string | null
  readonly tmdbId: number | null
}

/** The provider refused its credential: asking again cannot work until the operator fixes it. */
export class ProviderAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProviderAuthError'
  }
}

/**
 * One online source of metadata. Internal to this addon: no other addon provides metadata yet,
 * so it is an interface here and not a capability (D1125). A call that cannot be answered throws;
 * "no such title" is `null` / `[]`.
 */
/** A season as a source lists it, whether or not it lists any episode of it. */
export interface ProviderSeason {
  readonly season: number
  /** `YYYY-MM-DD`, or `YYYY` when only the year is known; `null`: neither. */
  readonly date: string | null
  readonly overview: string | null
}

/** How a source numbers a series: its seasons, and which of its episodes have a date. */
export interface SeasonListing {
  readonly seasons: readonly ProviderSeason[]
  readonly episodes: ReadonlyArray<{
    readonly season: number
    readonly episode: number
    readonly airDate: string | null
  }>
}

export interface MetadataProvider {
  readonly id: string
  /**
   * True when a match carries `translations`. Such a provider is also asked for an item whose text an
   * earlier step already gave, so the item can be shown in the language of whoever reads it.
   */
  readonly translates?: boolean
  /** True when a match and an episode carry `details`; such a provider is asked for an item that has none yet. */
  readonly providesDetails?: boolean
  /** True when a series match carries `seasonPosters` (an empty map when it has none); a cached one without the field is asked again. */
  readonly providesSeasonPosters?: boolean
  /** True when a movie match carries `details.trailer` (`null` when it has none); a cached one without the field is asked again, once. */
  readonly providesTrailers?: boolean
  /** What it can identify; a provider is never asked about another kind. */
  readonly kinds: readonly IdentifyKind[]
  identify(kind: IdentifyKind, title: string, year: number | null): Promise<ProviderMatch | null>
  /** Which ids `lookup` understands; absent means tvdb and imdb. */
  readonly lookupBy?: readonly LookupKey[]
  /** Optional: the match for ids already known (a pin), so the provider is not asked to guess by title. */
  lookup?(kind: IdentifyKind, ids: LookupIds): Promise<ProviderMatch | null>
  episodes(match: ProviderMatch): Promise<readonly ProviderEpisode[]>
  /** Series: asked when the main source numbers one another way than the library does. */
  numbering?(match: ProviderMatch): Promise<SeasonListing>
  /**
   * Movies: when the match can be had at home, and when it is in cinemas. Absent for a provider that
   * knows no release dates.
   */
  movieDates?(match: ProviderMatch): Promise<MovieDates>
  /** Movies: one collection by its id, `null` when there is none. Absent for a provider without them. */
  collection?(id: number): Promise<ProviderCollection | null>
  /** Movies: the collections matching a name. */
  searchCollections?(term: string): Promise<readonly CollectionRef[]>
  /** Series: whether more episodes may come, and the poster. Absent for a provider that does not know. */
  seriesOutlook?(match: ProviderMatch): Promise<SeriesOutlook>
}

/** The dates of a movie, `YYYY-MM-DD`; `null`: the provider holds none. */
export interface MovieDates {
  /** The digital or physical release: from this day on the movie is out. */
  readonly homeDate: string | null
  /** In cinemas. It never makes a movie out. */
  readonly cinemaDate: string | null
  /** What the same answer says of the movie besides; absent for a provider that does not know. */
  readonly facts?: MovieFacts
}

export interface MovieFacts {
  readonly certification: string | null
  readonly certificationCountry: string | null
  /** The collection it belongs to; `null`: to none. */
  readonly collection: Pick<CollectionRef, 'id' | 'name'> | null
}

export interface CollectionRef {
  readonly id: number
  readonly name: string
  readonly poster: string | null
}

/** One movie of a collection. */
export interface ProviderCollectionPart {
  readonly tmdbId: number
  readonly title: string
  /** `YYYY-MM-DD` of its first release of any kind; `null` while it is only announced. */
  readonly releaseDate: string | null
  readonly poster: string | null
}

export interface ProviderCollection extends CollectionRef {
  readonly parts: readonly ProviderCollectionPart[]
}

export interface SeriesOutlook {
  /** Ended or cancelled; `null` when the provider does not say. */
  readonly ended: boolean | null
  readonly poster: string | null
  /** Every season it lists; absent: it was not told which. */
  readonly seasons?: readonly ProviderSeason[]
}

/** One poster a source holds, with the language of its words. */
export interface ProviderPoster {
  readonly url: string
  /** Two-letter; `null`: no words (`textless`), or not said. */
  readonly language: string | null
  readonly textless: boolean
}

/** The pictures an image-only provider holds for one known title; either may be absent. */
export interface ProviderImages {
  readonly poster: string | null
  readonly fanart: string | null
}

/**
 * A source of pictures only (Fanart.tv). It never identifies by title: it is asked for ids an earlier
 * step already settled, and enrich takes only the poster and fanart still empty (first answer wins).
 */
export interface ImageProvider {
  readonly id: string
  readonly kinds: readonly IdentifyKind[]
  /** Which of the settled ids it can be asked by. */
  readonly lookupBy: readonly LookupKey[]
  /** `null` when it holds nothing for these ids; throws when it cannot answer. */
  images(kind: IdentifyKind, ids: LookupIds): Promise<ProviderImages | null>
  /** Every poster of one season of a series. Absent for a source without them. */
  seasonPosters?(tvdbId: number, season: number): Promise<readonly ProviderPoster[]>
}
