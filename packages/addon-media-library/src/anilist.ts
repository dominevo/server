import { z } from 'zod'
import type { IdentifyKind, MetadataProvider } from './metadata.js'
import { foldTitle } from './naming.js'
import { stripHtml, text } from './provider-text.js'
import type { RemoteFetch } from './remote-fetch.js'

export const ANILIST_ID = 'anilist'
const API = 'https://graphql.anilist.co'
/** Formats that make an anime a series, and a movie. */
const FORMATS: Readonly<Record<IdentifyKind, readonly string[]>> = {
  series: ['TV', 'TV_SHORT', 'ONA'],
  movie: ['MOVIE'],
}

const QUERY = `query ($search: String, $year: Int, $formats: [MediaFormat]) {
  Page(perPage: 15) {
    media(search: $search, seasonYear: $year, type: ANIME, format_in: $formats) {
      id
      seasonYear
      startDate { year }
      title { romaji english native }
      synonyms
      description(asHtml: false)
      coverImage { extraLarge }
      bannerImage
    }
  }
}`

const MediaSchema = z.object({
  id: z.number().int(),
  seasonYear: z.number().int().nullish(),
  startDate: z.object({ year: z.number().int().nullish() }).nullish(),
  title: z.object({
    romaji: z.string().nullish(),
    english: z.string().nullish(),
    native: z.string().nullish(),
  }),
  synonyms: z.array(z.string()).nullish(),
  description: z.string().nullish(),
  coverImage: z.object({ extraLarge: z.string().nullish() }).nullish(),
  bannerImage: z.string().nullish(),
})
const AnswerSchema = z.object({
  data: z.object({ Page: z.object({ media: z.array(MediaSchema) }) }),
})
type Media = z.infer<typeof MediaSchema>

export interface AnilistDeps {
  readonly fetch: RemoteFetch
}

const namesOf = (media: Media): readonly string[] =>
  [media.title.romaji, media.title.english, media.title.native, ...(media.synonyms ?? [])].filter(
    (name): name is string => typeof name === 'string' && name !== '',
  )

/**
 * AniList: anime only, keyless GraphQL. A title is trusted only when exactly one entry carries it
 * (romaji, english, native or a synonym). No ids of other databases and no per-episode titles.
 * Its rate limit answers 429, which is a failure the scan counts; there is no retry here.
 */
export function createAnilistProvider(deps: AnilistDeps): MetadataProvider {
  return {
    id: ANILIST_ID,
    kinds: ['movie', 'series'],
    lookupBy: [],
    async identify(kind, title, year) {
      const bytes = await deps.fetch(API, {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          query: QUERY,
          variables: {
            search: title,
            formats: FORMATS[kind],
            ...(year === null ? {} : { year }),
          },
        }),
      })
      const media = AnswerSchema.parse(JSON.parse(bytes.toString('utf8'))).data.Page.media
      const wanted = foldTitle(title)
      const exact = media.filter((entry) =>
        namesOf(entry).some((name) => foldTitle(name) === wanted),
      )
      const [only] = exact
      if (exact.length !== 1 || only === undefined) return null
      return {
        providerId: ANILIST_ID,
        remoteId: String(only.id),
        title:
          text(only.title.english) ?? text(only.title.romaji) ?? text(only.title.native) ?? title,
        year: only.seasonYear ?? only.startDate?.year ?? null,
        overview: stripHtml(only.description),
        tvdbId: null,
        tmdbId: null,
        imdbId: null,
        poster: text(only.coverImage?.extraLarge),
        fanart: text(only.bannerImage),
      }
    },
    async episodes() {
      return []
    },
  }
}
