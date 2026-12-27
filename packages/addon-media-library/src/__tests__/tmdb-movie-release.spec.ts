import { describe, expect, it } from 'vitest'
import type { ProviderMatch } from '../metadata.js'
import type { RemoteFetch } from '../remote-fetch.js'
import { createHouseholdTmdb } from '../household-tmdb.js'
import { createTmdbProvider } from '../tmdb.js'

const MATCH: ProviderMatch = {
  providerId: 'tmdb',
  remoteId: '700',
  title: 'Sample',
  year: 2025,
  overview: null,
  tvdbId: null,
  tmdbId: 700,
  imdbId: null,
  poster: null,
  fanart: null,
}

type Release = readonly [type: number, date: string]

/** The dates of a movie that TMDB describes so, for a household in Italy. */
async function datesOf(
  countries: Readonly<Record<string, readonly Release[]>>,
  first = '',
  household = { region: 'it', language: 'en' },
) {
  const urls: string[] = []
  const fetch: RemoteFetch = async (url) => {
    urls.push(url)
    if (new URL(url).pathname !== '/3/movie/700') throw new Error('HTTP 404')
    const results = Object.entries(countries).map(([country, releases]) => ({
      iso_3166_1: country,
      release_dates: releases.map(([type, date]) => ({
        type,
        release_date: `${date}T00:00:00.000Z`,
      })),
    }))
    return Buffer.from(
      JSON.stringify({ id: 700, title: 'Sample', release_date: first, release_dates: { results } }),
    )
  }
  const tmdb = createHouseholdTmdb({ fetch, token: 'tok', ...household })
  const dates = await tmdb.movieDates?.(MATCH)
  expect(urls[0]).toContain('append_to_response=release_dates')
  return dates && { homeDate: dates.homeDate, cinemaDate: dates.cinemaDate }
}

const [PREMIERE, LIMITED, CINEMA, DIGITAL, DISC, TV] = [1, 2, 3, 4, 5, 6] as const

describe('tmdb movieDates: when a movie is out at home, and when in cinemas', () => {
  it("takes both of the household's country, also when another one is earlier", async () => {
    const dates = await datesOf(
      {
        US: [
          [CINEMA, '2025-01-10'],
          [DIGITAL, '2025-03-01'],
        ],
        IT: [
          [CINEMA, '2025-02-01'],
          [DISC, '2025-06-01'],
          [DIGITAL, '2025-05-01'],
        ],
      },
      '2025-01-10',
    )
    expect(dates).toEqual({ homeDate: '2025-05-01', cinemaDate: '2025-02-01' })
  })

  it('the country is the region that is set, else that of the language', async () => {
    const both = {
      IT: [[DIGITAL, '2025-05-01']],
      DE: [[DIGITAL, '2025-06-01']],
    } as const
    const homeOf = async (region: string, language: string) =>
      (await datesOf(both, '', { region, language }))?.homeDate
    expect(await homeOf('de', 'it')).toBe('2025-06-01')
    expect(await homeOf('', 'it')).toBe('2025-05-01')
    expect(await homeOf('', 'de')).toBe('2025-06-01')
  })

  it('each is the earliest of any country when the own one has none', async () => {
    const dates = await datesOf({
      IT: [[CINEMA, '2025-02-01']],
      US: [
        [CINEMA, '2025-01-10'],
        [DIGITAL, '2025-04-20'],
      ],
      DE: [[DISC, '2025-04-10']],
    })
    expect(dates).toEqual({ homeDate: '2025-04-10', cinemaDate: '2025-02-01' })
  })

  it('a movie that is only in cinemas has no home date', async () => {
    const only = { homeDate: null, cinemaDate: '2025-02-01' }
    expect(await datesOf({ IT: [[CINEMA, '2025-02-01']] }, '2025-01-20')).toEqual(only)
    expect(await datesOf({ US: [[LIMITED, '2025-02-01']] }, '2025-01-20')).toEqual(only)
    expect(await datesOf({ US: [[PREMIERE, '2025-01-20']] }, '2025-02-01')).toEqual(only)
    expect(await datesOf({}, '2025-02-01')).toEqual(only)
  })

  it('a movie that never was in cinemas has no cinema date', async () => {
    const home = { homeDate: '2025-03-01', cinemaDate: null }
    expect(await datesOf({ US: [[DIGITAL, '2025-03-01']] }, '2025-03-01')).toEqual(home)
    const none = { homeDate: null, cinemaDate: null }
    expect(await datesOf({ US: [[TV, '2025-03-01']] }, '2025-03-01')).toEqual(none)
    expect(await datesOf({})).toEqual(none)
  })
})

describe('tmdb seriesOutlook: whether more episodes may come', () => {
  const outlook = async (show: Record<string, unknown>) =>
    createTmdbProvider({
      token: 'tok',
      fetch: async (url) => {
        if (new URL(url).pathname !== '/3/tv/700') throw new Error('HTTP 404')
        return Buffer.from(JSON.stringify({ id: 700, name: 'Sample', ...show }))
      },
    }).seriesOutlook?.(MATCH)

  it('ended and cancelled are over, any other status is not, no status is not known', async () => {
    expect((await outlook({ status: 'Ended' }))?.ended).toBe(true)
    expect((await outlook({ status: 'Canceled' }))?.ended).toBe(true)
    expect((await outlook({ status: 'In Production' }))?.ended).toBe(false)
    expect((await outlook({}))?.ended).toBeNull()
  })

  it('carries the poster as a full address', async () => {
    expect((await outlook({ poster_path: '/p.jpg' }))?.poster).toMatch(/^https:.*\/p\.jpg$/)
    expect((await outlook({}))?.poster).toBeNull()
  })
})
