import { describe, expect, it } from 'vitest'
import { ProviderAuthError } from '../metadata.js'
import type { RemoteFetch, RemoteFetchInit } from '../remote-fetch.js'
import { createTmdbProvider, TMDB_REJECTED } from '../tmdb.js'

const TOKEN = 'eyJ.secret-read-token.sig'

interface Call {
  readonly url: string
  readonly init: RemoteFetchInit | undefined
}

function fake(routes: Readonly<Record<string, unknown>>, status = new Map<string, number>()) {
  const calls: Call[] = []
  const fetch: RemoteFetch = async (url, init) => {
    calls.push({ url, init })
    const path = new URL(url).pathname
    const code = status.get(path)
    if (code !== undefined) throw new Error(`HTTP ${code}`)
    const body = routes[path]
    if (body === undefined) throw new Error('HTTP 404')
    return Buffer.from(JSON.stringify(body))
  }
  return { fetch, calls }
}

const MOVIE = {
  id: 603,
  title: 'The Matrix',
  release_date: '1999-03-30',
  overview: 'A hacker learns.',
  poster_path: '/p.jpg',
  backdrop_path: '/b.jpg',
  external_ids: { imdb_id: 'tt0133093' },
}
const SHOW = {
  id: 1399,
  name: 'Beta',
  first_air_date: '2011-04-17',
  overview: 'Online plot.',
  poster_path: '/sp.jpg',
  backdrop_path: '/sb.jpg',
  external_ids: { imdb_id: 'tt0944947', tvdb_id: 121361 },
  seasons: [{ season_number: 0 }, { season_number: 1 }],
}

describe('tmdb provider', () => {
  it('identifies a movie by title and year and maps ids and images', async () => {
    const { fetch, calls } = fake({
      '/3/search/movie': {
        results: [{ id: 603, title: 'The Matrix', release_date: '1999-03-30' }],
      },
      '/3/movie/603': MOVIE,
    })
    const match = await createTmdbProvider({ fetch, token: TOKEN }).identify(
      'movie',
      'The Matrix',
      1999,
    )
    expect(match).toEqual({
      providerId: 'tmdb',
      remoteId: '603',
      title: 'The Matrix',
      year: 1999,
      overview: 'A hacker learns.',
      tvdbId: null,
      tmdbId: 603,
      imdbId: 'tt0133093',
      poster: 'https://image.tmdb.org/t/p/w500/p.jpg',
      fanart: 'https://image.tmdb.org/t/p/w1280/b.jpg',
      translations: {},
    })
    expect(calls[0]?.url).toContain('year=1999')
    expect(calls[0]?.url).toContain('language=en-US')
  })

  it('identifies a series and reads the tvdb id from external ids', async () => {
    const { fetch, calls } = fake({
      '/3/search/tv': {
        results: [{ id: 1399, name: 'Beta', first_air_date: '2011-04-17' }],
      },
      '/3/tv/1399': SHOW,
    })
    const match = await createTmdbProvider({ fetch, token: TOKEN }).identify('series', 'Beta', 2011)
    expect(match?.tvdbId).toBe(121361)
    expect(match?.imdbId).toBe('tt0944947')
    expect(calls[0]?.url).toContain('first_air_date_year=2011')
  })

  it('answers null when no result is named like the title', async () => {
    const { fetch } = fake({
      '/3/search/tv': {
        results: [
          { id: 1, name: 'Beta Max', first_air_date: '2011-01-01' },
          { id: 2, name: 'Beta Two', first_air_date: '2015-01-01' },
        ],
      },
    })
    expect(
      await createTmdbProvider({ fetch, token: TOKEN }).identify('series', 'Beta', null),
    ).toBeNull()
  })

  it('prefers the exact-title result of the asked year', async () => {
    const { fetch } = fake({
      '/3/search/movie': {
        results: [
          { id: 10, title: 'Dune', release_date: '1984-12-14' },
          { id: 11, title: 'Dune', release_date: '2021-09-15' },
        ],
      },
      '/3/movie/11': {
        ...MOVIE,
        id: 11,
        title: 'Dune',
        release_date: '2021-09-15',
      },
    })
    const match = await createTmdbProvider({ fetch, token: TOKEN }).identify('movie', 'Dune', 2021)
    expect(match?.remoteId).toBe('11')
  })

  it('looks up by imdb id, tvdb id and tmdb id', async () => {
    const { fetch, calls } = fake({
      '/3/find/tt0133093': { movie_results: [{ id: 603 }], tv_results: [] },
      '/3/find/121361': { movie_results: [], tv_results: [{ id: 1399 }] },
      '/3/movie/603': MOVIE,
      '/3/tv/1399': SHOW,
    })
    const provider = createTmdbProvider({ fetch, token: TOKEN })
    const none = { tvdbId: null, imdbId: null, tmdbId: null }
    expect((await provider.lookup?.('movie', { ...none, imdbId: 'tt0133093' }))?.tmdbId).toBe(603)
    expect(calls[0]?.url).toContain('external_source=imdb_id')
    expect((await provider.lookup?.('series', { ...none, tvdbId: 121361 }))?.tmdbId).toBe(1399)
    expect(calls.find((c) => c.url.includes('/find/121361'))?.url).toContain(
      'external_source=tvdb_id',
    )
    const before = calls.length
    expect((await provider.lookup?.('movie', { ...none, tmdbId: 603 }))?.title).toBe('The Matrix')
    expect(calls.slice(before).map((c) => new URL(c.url).pathname)).toEqual(['/3/movie/603'])
    expect(await provider.lookup?.('movie', none)).toBeNull()
  })

  it('answers null for a tmdb id TMDB does not know', async () => {
    const { fetch } = fake({})
    expect(
      await createTmdbProvider({ fetch, token: TOKEN }).lookup?.('movie', {
        tvdbId: null,
        imdbId: null,
        tmdbId: 9,
      }),
    ).toBeNull()
  })

  it('lists the episodes of every season', async () => {
    const { fetch } = fake({
      '/3/tv/1399': SHOW,
      '/3/tv/1399/season/0': {
        episodes: [{ season_number: 0, episode_number: 1, name: 'Special' }],
      },
      '/3/tv/1399/season/1': {
        episodes: [
          {
            season_number: 1,
            episode_number: 1,
            name: 'Pilot',
            overview: 'Start',
            still_path: '/s.jpg',
          },
        ],
      },
    })
    const provider = createTmdbProvider({ fetch, token: TOKEN })
    const list = await provider.episodes({
      providerId: 'tmdb',
      remoteId: '1399',
      title: 'Beta',
      year: 2011,
      overview: null,
      tvdbId: null,
      tmdbId: 1399,
      imdbId: null,
      poster: null,
      fanart: null,
    })
    expect(list).toEqual([
      { season: 0, episode: 1, title: 'Special', overview: null, still: null },
      {
        season: 1,
        episode: 1,
        title: 'Pilot',
        overview: 'Start',
        still: 'https://image.tmdb.org/t/p/w300/s.jpg',
      },
    ])
  })

  it('sends the token as a Bearer header only, never in a URL', async () => {
    const { fetch, calls } = fake({
      '/3/search/movie': {
        results: [{ id: 603, title: 'The Matrix', release_date: '1999-03-30' }],
      },
      '/3/movie/603': MOVIE,
    })
    await createTmdbProvider({ fetch, token: TOKEN }).identify('movie', 'The Matrix', null)
    expect(calls.length).toBeGreaterThan(1)
    for (const call of calls) {
      expect(call.init?.headers?.['Authorization']).toBe(`Bearer ${TOKEN}`)
      expect(call.url).not.toContain(TOKEN)
      expect(call.url).not.toMatch(/api_key/)
    }
  })

  it('turns a 401 into an auth error that never carries the token', async () => {
    const { fetch } = fake({}, new Map([['/3/search/movie', 401]]))
    const error = await createTmdbProvider({ fetch, token: TOKEN })
      .identify('movie', 'X', null)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderAuthError)
    expect(error instanceof Error && error.message).toBe(TMDB_REJECTED)
    expect(String(error)).not.toContain(TOKEN)
  })

  it('asks for translations on the details call and keeps the base text of the asked language', async () => {
    const { fetch, calls } = fake({
      '/3/movie/603': {
        ...MOVIE,
        title: 'Matrix',
        overview: 'Un hacker scopre.',
        translations: {
          translations: [
            { iso_639_1: 'en', data: { title: 'The Matrix', overview: 'A hacker learns.' } },
            { iso_639_1: 'de', data: { title: 'Matrix', overview: '' } },
            { iso_639_1: 'fr', data: { title: '', overview: '' } },
            { iso_639_1: 'pt', data: { title: 'Matrix PT', overview: 'Um hacker.' } },
            { iso_639_1: 'PT', data: { title: 'Matrix BR', overview: 'Outro.' } },
          ],
        },
      },
    })
    const match = await createTmdbProvider({ fetch, token: TOKEN, language: 'it' }).lookup?.(
      'movie',
      { tvdbId: null, imdbId: null, tmdbId: 603 },
    )
    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('append_to_response')).toBe('external_ids,translations')
    expect(url.searchParams.get('language')).toBe('it')
    expect(match?.title).toBe('Matrix')
    expect(match?.overview).toBe('Un hacker scopre.')
    expect(match?.translations).toEqual({
      en: { title: 'The Matrix', overview: 'A hacker learns.' },
      de: { title: 'Matrix', overview: null },
      pt: { title: 'Matrix PT', overview: 'Um hacker.' },
    })
  })

  it('reads a series translation title from `name` and answers an empty map when TMDB sends none', async () => {
    const { fetch } = fake({
      '/3/tv/1399': {
        ...SHOW,
        translations: {
          translations: [{ iso_639_1: 'it', data: { name: 'Beta IT', overview: 'Trama.' } }],
        },
      },
      '/3/tv/1400': { ...SHOW, id: 1400 },
    })
    const provider = createTmdbProvider({ fetch, token: TOKEN })
    const none = { tvdbId: null, imdbId: null }
    expect((await provider.lookup?.('series', { ...none, tmdbId: 1399 }))?.translations).toEqual({
      it: { title: 'Beta IT', overview: 'Trama.' },
    })
    expect((await provider.lookup?.('series', { ...none, tmdbId: 1400 }))?.translations).toEqual({})
  })

  it('translates nothing for episodes: the season call is asked once, in the base language', async () => {
    const { fetch, calls } = fake({
      '/3/tv/1399': SHOW,
      '/3/tv/1399/season/1': { episodes: [] },
      '/3/tv/1399/season/0': { episodes: [] },
    })
    await createTmdbProvider({ fetch, token: TOKEN, language: 'it' }).episodes({
      providerId: 'tmdb',
      remoteId: '1399',
      title: 'Beta',
      year: 2011,
      overview: null,
      tvdbId: null,
      tmdbId: 1399,
      imdbId: null,
      poster: null,
      fanart: null,
    })
    for (const call of calls) {
      expect(new URL(call.url).searchParams.get('language')).toBe('it')
      expect(call.url).not.toContain('translations')
    }
  })
})
