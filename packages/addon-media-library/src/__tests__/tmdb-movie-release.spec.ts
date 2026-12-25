import { describe, expect, it } from 'vitest'
import type { ProviderMatch } from '../metadata.js'
import type { RemoteFetch } from '../remote-fetch.js'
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

function provider(movie: unknown) {
  const urls: string[] = []
  const fetch: RemoteFetch = async (url) => {
    urls.push(url)
    if (new URL(url).pathname !== '/3/movie/700') throw new Error('HTTP 404')
    return Buffer.from(JSON.stringify(movie))
  }
  return { urls, provider: createTmdbProvider({ fetch, token: 'tok' }) }
}

const release = (type: number, date: string) => ({ type, release_date: `${date}T00:00:00.000Z` })

describe('tmdb movieReleaseDate: the date a movie counts as released', () => {
  it('is the earliest digital or physical release in any country, not the theatrical one', async () => {
    const { provider: tmdb, urls } = provider({
      id: 700,
      title: 'Sample',
      release_date: '2025-02-01',
      release_dates: {
        results: [
          { iso_3166_1: 'US', release_dates: [release(3, '2025-02-01'), release(4, '2025-04-20')] },
          { iso_3166_1: 'DE', release_dates: [release(5, '2025-04-10'), release(4, '2025-05-01')] },
        ],
      },
    })
    expect(await tmdb.movieReleaseDate?.(MATCH)).toBe('2025-04-10')
    expect(urls[0]).toContain('append_to_response=release_dates')
  })

  it('falls back to the theatrical date when no digital or physical date is known', async () => {
    const { provider: tmdb } = provider({
      id: 700,
      title: 'Sample',
      release_date: '2025-02-01',
      release_dates: { results: [{ iso_3166_1: 'US', release_dates: [release(1, '2025-01-20')] }] },
    })
    expect(await tmdb.movieReleaseDate?.(MATCH)).toBe('2025-02-01')
  })

  it('is null when TMDB holds no date at all', async () => {
    const { provider: tmdb } = provider({ id: 700, title: 'Sample', release_date: '' })
    expect(await tmdb.movieReleaseDate?.(MATCH)).toBeNull()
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
