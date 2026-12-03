import { describe, expect, it } from 'vitest'
import { ProviderAuthError } from '../metadata.js'
import { createTvdbProvider, TVDB_REJECTED } from '../tvdb.js'
import { fakeFetch, type FakeCall } from './provider-fake.js'

const KEY = 'tvdb-secret-key'
const path = (call: FakeCall) => new URL(call.url).pathname

const SERIES = {
  data: {
    id: 121361,
    name: 'Beta',
    year: '2011',
    overview: 'Online plot.',
    image: 'https://art/fallback.jpg',
    remoteIds: [
      { id: 'tt0944947', sourceName: 'IMDB' },
      { id: '1399', sourceName: 'TheMovieDB.com' },
    ],
    artworks: [
      { image: 'https://art/poster-low.jpg', type: 2, score: 1 },
      { image: 'https://art/poster.jpg', type: 2, score: 9 },
      { image: 'https://art/bg.jpg', type: 3, score: 5 },
    ],
  },
}
const MOVIE = {
  data: {
    id: 77,
    name: 'Dune',
    year: '2021',
    overview: 'Sand.',
    remoteIds: [{ id: 'tt1160419', sourceName: 'IMDB' }],
    artworks: [
      { image: 'https://art/mp.jpg', type: 14, score: 3 },
      { image: 'https://art/mb.jpg', type: 15, score: 3 },
    ],
  },
}

function server(over: (call: FakeCall) => unknown | undefined = () => undefined) {
  let logins = 0
  const fake = fakeFetch((call) => {
    const custom = over(call)
    if (custom !== undefined) return custom
    const p = path(call)
    if (p === '/v4/login') {
      logins += 1
      return { data: { token: `tok-${logins}` } }
    }
    if (p === '/v4/search')
      return {
        data: [
          { tvdb_id: '121361', name: 'Beta', year: '2011' },
          { tvdb_id: '5', name: 'Beta Two', year: '2011' },
        ],
      }
    if (p === '/v4/series/121361/extended') return SERIES
    if (p === '/v4/movies/77/extended') return MOVIE
    if (p === '/v4/search/remoteid/tt1160419') return { data: [{ movie: { id: 77 } }] }
    if (p === '/v4/search/remoteid/tt0944947') return { data: [{ series: { id: 121361 } }] }
    if (p === '/v4/series/121361/episodes/default')
      return new URL(call.url).searchParams.get('page') === '0'
        ? {
            data: {
              episodes: [
                {
                  seasonNumber: 1,
                  number: 1,
                  name: 'Pilot',
                  overview: 'o',
                  image: 'https://art/e1.jpg',
                },
              ],
            },
            links: { next: 1 },
          }
        : {
            data: { episodes: [{ seasonNumber: 1, number: 2, name: 'Two' }] },
            links: { next: null },
          }
    return 404
  })
  return { ...fake, logins: () => logins }
}

describe('tvdb provider', () => {
  it('identifies a series by exact title, maps ids and the best artwork', async () => {
    const { fetch, calls } = server()
    const match = await createTvdbProvider({ fetch, apiKey: KEY }).identify('series', 'Beta', 2011)
    expect(match).toEqual({
      providerId: 'tvdb',
      remoteId: '121361',
      title: 'Beta',
      year: 2011,
      overview: 'Online plot.',
      tvdbId: 121361,
      tmdbId: 1399,
      imdbId: 'tt0944947',
      poster: 'https://art/poster.jpg',
      fanart: 'https://art/bg.jpg',
    })
    const search = calls.find((call) => path(call) === '/v4/search')
    expect(new URL(search?.url ?? '').searchParams.get('type')).toBe('series')
    expect(new URL(search?.url ?? '').searchParams.get('year')).toBe('2011')
  })

  it('identifies a movie and uses the movie artwork types', async () => {
    const { fetch } = server((call) =>
      path(call) === '/v4/search'
        ? { data: [{ tvdb_id: '77', name: 'Dune', year: '2021' }] }
        : undefined,
    )
    const match = await createTvdbProvider({ fetch, apiKey: KEY }).identify('movie', 'Dune', null)
    expect(match?.poster).toBe('https://art/mp.jpg')
    expect(match?.fanart).toBe('https://art/mb.jpg')
    expect(match?.imdbId).toBe('tt1160419')
  })

  it('answers null for an ambiguous or unknown title', async () => {
    const { fetch } = server((call) =>
      path(call) === '/v4/search'
        ? {
            data: [
              { tvdb_id: '1', name: 'Dune', year: '1984' },
              { tvdb_id: '77', name: 'Dune', year: '2021' },
            ],
          }
        : undefined,
    )
    const provider = createTvdbProvider({ fetch, apiKey: KEY })
    expect(await provider.identify('movie', 'Dune', null)).toBeNull()
    expect((await provider.identify('movie', 'Dune', 2021))?.tvdbId).toBe(77)
    expect(await provider.identify('movie', 'Nothing Like It', null)).toBeNull()
  })

  it('looks up by tvdb, imdb and tmdb ids', async () => {
    const { fetch } = server()
    const provider = createTvdbProvider({ fetch, apiKey: KEY })
    const none = { tvdbId: null, imdbId: null, tmdbId: null }
    expect((await provider.lookup?.('series', { ...none, tvdbId: 121361 }))?.title).toBe('Beta')
    expect((await provider.lookup?.('movie', { ...none, imdbId: 'tt1160419' }))?.tvdbId).toBe(77)
    expect(await provider.lookup?.('movie', { ...none, imdbId: 'tt9999999' })).toBeNull()
    expect(await provider.lookup?.('movie', none)).toBeNull()
  })

  it('reads every page of episodes', async () => {
    const { fetch } = server()
    const provider = createTvdbProvider({ fetch, apiKey: KEY })
    const match = await provider.identify('series', 'Beta', 2011)
    const episodes = await provider.episodes(
      match ??
        (() => {
          throw new Error('no match')
        })(),
    )
    expect(episodes.map((entry) => [entry.season, entry.episode, entry.title])).toEqual([
      [1, 1, 'Pilot'],
      [1, 2, 'Two'],
    ])
    expect(episodes[0]?.still).toBe('https://art/e1.jpg')
  })

  it('logs in once, keeps the token, and sends the key only in the login body', async () => {
    const { fetch, calls, logins } = server()
    const provider = createTvdbProvider({ fetch, apiKey: KEY })
    await provider.identify('series', 'Beta', 2011)
    await provider.lookup?.('series', {
      tvdbId: 121361,
      imdbId: null,
      tmdbId: null,
    })
    expect(logins()).toBe(1)
    for (const call of calls) {
      expect(call.url).not.toContain(KEY)
      if (path(call) === '/v4/login') expect(call.init?.body).toBe(JSON.stringify({ apikey: KEY }))
      else expect(call.init?.headers?.['Authorization']).toBe('Bearer tok-1')
    }
  })

  it('logs in again once on a 401, then retries', async () => {
    let first = true
    const { fetch, logins } = server((call) => {
      if (path(call) === '/v4/series/121361/extended' && first) {
        first = false
        return 401
      }
      return undefined
    })
    const match = await createTvdbProvider({ fetch, apiKey: KEY }).lookup?.('series', {
      tvdbId: 121361,
      imdbId: null,
      tmdbId: null,
    })
    expect(match?.title).toBe('Beta')
    expect(logins()).toBe(2)
  })

  it('turns a second 401 and a refused login into an auth error without the key', async () => {
    const stuck = server((call) => (path(call).includes('/series/') ? 401 : undefined))
    const second = await createTvdbProvider({ fetch: stuck.fetch, apiKey: KEY })
      .lookup?.('series', { tvdbId: 121361, imdbId: null, tmdbId: null })
      .catch((e: unknown) => e)
    expect(second).toBeInstanceOf(ProviderAuthError)
    expect(stuck.logins()).toBe(2)
    const refused = server((call) => (path(call) === '/v4/login' ? 401 : undefined))
    const error = await createTvdbProvider({
      fetch: refused.fetch,
      apiKey: KEY,
    })
      .identify('series', 'Beta', null)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderAuthError)
    expect(error instanceof Error && error.message).toBe(TVDB_REJECTED)
    expect(String(error)).not.toContain(KEY)
  })
})
