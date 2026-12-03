import { z } from 'zod'

/** What a provider may be asked about: a series or a movie, by title and year. */
export type IdentifyKind = 'series' | 'movie'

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
})
export type ProviderMatch = z.infer<typeof ProviderMatchSchema>

export const ProviderEpisodeSchema = z.object({
  season: z.number().int(),
  episode: z.number().int(),
  title: z.string().nullable(),
  overview: z.string().nullable(),
  still: z.string().nullable(),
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
export interface MetadataProvider {
  readonly id: string
  /** What it can identify; a provider is never asked about another kind. */
  readonly kinds: readonly IdentifyKind[]
  identify(kind: IdentifyKind, title: string, year: number | null): Promise<ProviderMatch | null>
  /** Which ids `lookup` understands; absent means tvdb and imdb. */
  readonly lookupBy?: readonly LookupKey[]
  /** Optional: the match for ids already known (a pin), so the provider is not asked to guess by title. */
  lookup?(kind: IdentifyKind, ids: LookupIds): Promise<ProviderMatch | null>
  episodes(match: ProviderMatch): Promise<readonly ProviderEpisode[]>
}
