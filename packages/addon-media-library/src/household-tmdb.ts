/** TMDB for the followed titles: its texts in the language of the server, its dates in the household's country. */
import type { MetadataProvider } from './metadata.js'
import type { RemoteFetch } from './remote-fetch.js'
import { householdCountryOf } from './streaming.js'
import { createTmdbProvider, type TmdbClient, tmdbLanguageOf } from './tmdb.js'

export interface HouseholdTmdb {
  readonly token: string
  /** The region set for "Where to watch"; empty: that of the language. */
  readonly region: string
  /** The language of the server. */
  readonly language: string
  readonly fetch: RemoteFetch
  readonly client?: TmdbClient
}

export function createHouseholdTmdb({
  token,
  region,
  language,
  fetch,
  client,
}: HouseholdTmdb): MetadataProvider {
  return createTmdbProvider({
    country: householdCountryOf(region, language),
    fetch,
    token,
    language: tmdbLanguageOf(language),
    ...(client === undefined ? {} : { client }),
  })
}
