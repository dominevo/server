import { z } from 'zod'
import type { IdentifyKind, MetadataProvider, ProviderEpisode, ProviderMatch } from './metadata.js'
import { foldTitle } from './naming.js'
import type { RemoteFetch } from './remote-fetch.js'

export const TVMAZE_ID = 'tvmaze'
const API = 'https://api.tvmaze.com'

/** TVmaze allows about 20 calls per 10 seconds; one call every 600 ms stays under it. */
export const TVMAZE_MIN_GAP_MS = 600

const ImageSchema = z
  .object({ medium: z.string().nullish(), original: z.string().nullish() })
  .nullish()

const ShowSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  premiered: z.string().nullish(),
  summary: z.string().nullish(),
  image: ImageSchema,
  externals: z
    .object({ thetvdb: z.number().int().nullish(), imdb: z.string().nullish() })
    .nullish(),
})
const SearchSchema = z.array(z.object({ score: z.number(), show: ShowSchema }))
const SeasonSchema = z.object({
  number: z.number().int(),
  premiereDate: z.string().nullish(),
  summary: z.string().nullish(),
})

/** TVmaze answers an empty string for a date it does not know. */
const textOrNull = (value: string | null | undefined): string | null =>
  value === null || value === undefined || value === '' ? null : value

const EpisodeSchema = z.object({
  airdate: z.string().nullish(),
  name: z.string().nullish(),
  season: z.number().int(),
  number: z.number().int().nullish(),
  summary: z.string().nullish(),
  image: ImageSchema,
})

export interface TvmazeDeps {
  readonly fetch: RemoteFetch
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
  readonly minGapMs?: number
}

/** The summary field is HTML; keep the text. */
function plain(html: string | null | undefined): string | null {
  if (html === null || html === undefined) return null
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d{1,6});|&#x([0-9a-f]{1,6});/gi, (_whole, dec, hex) => {
      const code = typeof dec === 'string' ? Number(dec) : Number.parseInt(String(hex), 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
  return text === '' ? null : text
}

function imageOf(image: z.infer<typeof ImageSchema>): string | null {
  const url = image?.original ?? image?.medium ?? null
  return url !== null && url.startsWith('https://') ? url : null
}

function yearOf(premiered: string | null | undefined): number | null {
  const match = /^(\d{4})/.exec(premiered ?? '')
  return match?.[1] === undefined ? null : Number(match[1])
}

/** TVmaze: keyless, series only. Every call goes through the shared remote fetch and one spaced queue. */
export function createTvmazeProvider(deps: TvmazeDeps): MetadataProvider {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  const now = deps.now ?? Date.now
  const gap = deps.minGapMs ?? TVMAZE_MIN_GAP_MS
  let tail: Promise<unknown> = Promise.resolve()
  let lastCallAt = Number.NEGATIVE_INFINITY

  const call = (path: string): Promise<unknown> => {
    const run = async (): Promise<unknown> => {
      const wait = lastCallAt + gap - now()
      if (wait > 0) await sleep(wait)
      lastCallAt = now()
      const bytes = await deps.fetch(`${API}${path}`)
      return JSON.parse(bytes.toString('utf8'))
    }
    const result = tail.then(run, run)
    tail = result.catch(() => undefined)
    return result
  }

  const matchOf = (show: z.infer<typeof ShowSchema>): ProviderMatch => ({
    providerId: TVMAZE_ID,
    remoteId: String(show.id),
    title: show.name,
    year: yearOf(show.premiered),
    overview: plain(show.summary),
    tvdbId: show.externals?.thetvdb ?? null,
    tmdbId: null,
    imdbId: show.externals?.imdb ?? null,
    poster: imageOf(show.image),
    fanart: null,
  })

  return {
    id: TVMAZE_ID,
    kinds: ['series'],
    async lookup(_kind, ids) {
      const query =
        ids.tvdbId !== null
          ? `thetvdb=${ids.tvdbId}`
          : ids.imdbId !== null
            ? `imdb=${encodeURIComponent(ids.imdbId)}`
            : null
      if (query === null) return null
      try {
        return matchOf(ShowSchema.parse(await call(`/lookup/shows?${query}`)))
      } catch (error) {
        // TVmaze answers 404 for an id it does not know: that is "nothing", not a failure.
        if (error instanceof Error && /\b404\b/.test(error.message)) return null
        throw error
      }
    },
    async identify(_kind: IdentifyKind, title: string, year: number | null) {
      const found = SearchSchema.parse(await call(`/search/shows?q=${encodeURIComponent(title)}`))
      const sameYear =
        year === null ? undefined : found.find((entry) => yearOf(entry.show.premiered) === year)
      const top = found[0]
      // With a year that no result carries, only a result named exactly like the title is trusted.
      const hit =
        sameYear ??
        (year === null || (top !== undefined && foldTitle(top.show.name) === foldTitle(title))
          ? top
          : undefined)
      if (hit === undefined) return null
      const show = hit.show
      const match: ProviderMatch = {
        providerId: TVMAZE_ID,
        remoteId: String(show.id),
        title: show.name,
        year: yearOf(show.premiered),
        overview: plain(show.summary),
        tvdbId: show.externals?.thetvdb ?? null,
        tmdbId: null,
        imdbId: show.externals?.imdb ?? null,
        poster: imageOf(show.image),
        fanart: null,
      }
      return match
    },
    async numbering(match) {
      const base = `/shows/${encodeURIComponent(match.remoteId)}`
      const seasons = z.array(SeasonSchema).parse(await call(`${base}/seasons`))
      const episodes = z.array(EpisodeSchema).parse(await call(`${base}/episodes`))
      return {
        seasons: seasons.map((entry) => ({
          season: entry.number,
          date: textOrNull(entry.premiereDate),
          overview: plain(entry.summary),
        })),
        episodes: episodes.flatMap((entry) =>
          entry.number === null || entry.number === undefined
            ? []
            : [{ season: entry.season, episode: entry.number, airDate: textOrNull(entry.airdate) }],
        ),
      }
    },
    async episodes(match) {
      const list = z
        .array(EpisodeSchema)
        .parse(await call(`/shows/${encodeURIComponent(match.remoteId)}/episodes?specials=1`))
      return list.flatMap((entry): ProviderEpisode[] =>
        entry.number === null || entry.number === undefined
          ? []
          : [
              {
                season: entry.season,
                episode: entry.number,
                title: entry.name ?? null,
                overview: plain(entry.summary),
                still: imageOf(entry.image),
              },
            ],
      )
    },
  }
}
