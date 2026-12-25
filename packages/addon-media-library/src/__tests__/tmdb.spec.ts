import { describe, expect, it } from 'vitest'
import { EMPTY_DETAILS } from '../item-details.js'
import { ProviderAuthError } from '../metadata.js'
import type { RemoteFetch, RemoteFetchInit } from '../remote-fetch.js'
import { RateLimitedError } from '../remote-fetch.js'
import {
  createTmdbProvider,
  TMDB_MAX_RETRY_WAIT_MS,
  TMDB_MIN_INTERVAL_MS,
  createTmdbClient,
  TMDB_REJECTED,
  tmdbRegionOf,
} from '../tmdb.js'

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
      details: { ...EMPTY_DETAILS, trailer: null },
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

  it('a series answer that lists no seasons still carries an empty season-poster map; a movie carries none', async () => {
    const { seasons: _seasons, ...bare } = SHOW
    const show = fake({
      '/3/search/tv': { results: [{ id: 1399, name: 'Beta', first_air_date: '2011-04-17' }] },
      '/3/tv/1399': bare,
    })
    const series = await createTmdbProvider({ fetch: show.fetch, token: TOKEN }).identify(
      'series',
      'Beta',
      2011,
    )
    expect(series?.seasonPosters).toEqual({})
    const movie = fake({
      '/3/search/movie': {
        results: [{ id: 603, title: 'The Matrix', release_date: '1999-03-30' }],
      },
      '/3/movie/603': MOVIE,
    })
    const found = await createTmdbProvider({ fetch: movie.fetch, token: TOKEN }).identify(
      'movie',
      'The Matrix',
      1999,
    )
    expect(found?.seasonPosters).toBeUndefined()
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

  it('keeps the air date of an episode, and omits it when TMDB gives none', async () => {
    const { fetch } = fake({
      '/3/tv/1399': SHOW,
      '/3/tv/1399/season/0': { episodes: [] },
      '/3/tv/1399/season/1': {
        episodes: [
          { season_number: 1, episode_number: 1, name: 'One', air_date: '2011-04-17' },
          { season_number: 1, episode_number: 2, name: 'Two', air_date: null },
          { season_number: 1, episode_number: 3, name: 'Three', air_date: '' },
        ],
      },
    })
    const list = await createTmdbProvider({ fetch, token: TOKEN }).episodes({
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
    expect(list.map((entry) => entry.airDate)).toEqual(['2011-04-17', undefined, undefined])
    expect('airDate' in (list[1] ?? {})).toBe(false)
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
      {
        season: 0,
        episode: 1,
        title: 'Special',
        overview: null,
        still: null,
        details: EMPTY_DETAILS,
      },
      {
        season: 1,
        episode: 1,
        title: 'Pilot',
        overview: 'Start',
        still: 'https://image.tmdb.org/t/p/w300/s.jpg',
        details: EMPTY_DETAILS,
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
    expect(url.searchParams.get('append_to_response')).toBe(
      'external_ids,translations,credits,release_dates,videos',
    )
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

  describe('credits, rating and genres', () => {
    const MOVIE_FULL = {
      ...MOVIE,
      genres: [
        { id: 28, name: 'Azione' },
        { id: 878, name: 'Fantascienza' },
      ],
      runtime: 136,
      credits: {
        cast: [
          { id: 6384, name: 'Keanu Reeves', character: 'Neo', order: 0, profile_path: '/k.jpg' },
          { id: 2975, name: 'Laurence Fishburne', character: 'Morpheus', order: 1 },
        ],
        crew: [
          { id: 9339, name: 'Lana Wachowski', job: 'Director', profile_path: '/l.jpg' },
          { id: 9340, name: 'Lilly Wachowski', job: 'Director' },
          { id: 9339, name: 'Lana Wachowski', job: 'Writer' },
          { id: 1, name: 'A Gaffer', job: 'Gaffer' },
        ],
      },
      release_dates: {
        results: [
          { iso_3166_1: 'US', release_dates: [{ certification: 'R' }] },
          { iso_3166_1: 'IT', release_dates: [{ certification: '' }, { certification: 'T' }] },
        ],
      },
    }
    const SHOW_FULL = {
      ...SHOW,
      genres: [{ id: 18, name: 'Drama' }],
      episode_run_time: [58],
      created_by: [{ id: 7, name: 'The Creator', profile_path: '/c.jpg' }],
      aggregate_credits: {
        cast: [
          {
            id: 11,
            name: 'An Actor',
            roles: [{ character: 'Hero' }, { character: 'Alias' }],
            order: 0,
            profile_path: '/a.jpg',
          },
        ],
        crew: [{ id: 12, name: 'A Director', jobs: [{ job: 'Director' }], profile_path: '/d.jpg' }],
      },
      content_ratings: {
        results: [
          { iso_3166_1: 'US', rating: 'TV-MA' },
          { iso_3166_1: 'IT', rating: '14' },
        ],
      },
    }

    it("reads a movie's genres, runtime, crew, cast and the rating of the server region from ONE details call", async () => {
      const { fetch, calls } = fake({ '/3/movie/603': MOVIE_FULL })
      const match = await createTmdbProvider({ fetch, token: TOKEN, language: 'it' }).lookup?.(
        'movie',
        { tvdbId: null, imdbId: null, tmdbId: 603 },
      )
      expect(calls).toHaveLength(1)
      expect(match?.details).toEqual({
        genres: { it: ['Azione', 'Fantascienza'] },
        runtimeMinutes: 136,
        certification: 'T',
        certificationCountry: 'IT',
        creators: [],
        directors: [
          { id: 9339, name: 'Lana Wachowski', photo: 'https://image.tmdb.org/t/p/w185/l.jpg' },
          { id: 9340, name: 'Lilly Wachowski', photo: null },
        ],
        writers: [{ id: 9339, name: 'Lana Wachowski', photo: null }],
        cast: [
          {
            id: 6384,
            name: 'Keanu Reeves',
            character: 'Neo',
            order: 0,
            photo: 'https://image.tmdb.org/t/p/w185/k.jpg',
          },
          { id: 2975, name: 'Laurence Fishburne', character: 'Morpheus', order: 1, photo: null },
        ],
        guestStars: [],
        trailer: null,
      })
    })

    it('reads a series from aggregate credits and content ratings, in the same one call', async () => {
      const { fetch, calls } = fake({ '/3/tv/1399': SHOW_FULL })
      const match = await createTmdbProvider({ fetch, token: TOKEN }).lookup?.('series', {
        tvdbId: null,
        imdbId: null,
        tmdbId: 1399,
      })
      expect(calls).toHaveLength(1)
      const url = new URL(calls[0]?.url ?? '')
      expect(url.searchParams.get('append_to_response')).toBe(
        'external_ids,translations,aggregate_credits,content_ratings',
      )
      expect(match?.details).toMatchObject({
        genres: { en: ['Drama'] },
        runtimeMinutes: 58,
        certification: 'TV-MA',
        creators: [{ id: 7, name: 'The Creator' }],
        directors: [{ id: 12, name: 'A Director' }],
        cast: [{ id: 11, name: 'An Actor', character: 'Hero', order: 0 }],
      })
    })

    async function detailsOf(kind: 'movie' | 'series', language: string, body: unknown) {
      const path = kind === 'movie' ? '/3/movie/603' : '/3/tv/1399'
      const { fetch } = fake({ [path]: body })
      const match = await createTmdbProvider({
        fetch,
        token: TOKEN,
        language,
      }).lookup?.(kind, {
        tvdbId: null,
        imdbId: null,
        tmdbId: kind === 'movie' ? 603 : 1399,
      })
      return match?.details
    }

    it('keeps the rating of the requested region when it has one', async () => {
      const series = await detailsOf('series', 'it', SHOW_FULL)
      expect(series).toMatchObject({ certification: '14', certificationCountry: 'IT' })
    })

    it('falls back to the US rating of a series when the region has none', async () => {
      const body = {
        ...SHOW_FULL,
        content_ratings: {
          results: [
            { iso_3166_1: 'US', rating: 'TV-MA' },
            { iso_3166_1: 'IT', rating: '' },
          ],
        },
      }
      expect(await detailsOf('series', 'it', body)).toMatchObject({
        certification: 'TV-MA',
        certificationCountry: 'US',
      })
      const noRegion = {
        ...SHOW_FULL,
        content_ratings: { results: [{ iso_3166_1: 'US', rating: 'TV-14' }] },
      }
      expect((await detailsOf('series', 'it', noRegion))?.certification).toBe('TV-14')
    })

    it('falls back to the US rating of a movie when the region has none', async () => {
      const body = {
        ...MOVIE_FULL,
        release_dates: {
          results: [
            { iso_3166_1: 'DE', release_dates: [{ certification: '16' }] },
            {
              iso_3166_1: 'US',
              release_dates: [{ certification: '' }, { certification: 'PG' }],
            },
            { iso_3166_1: 'IT', release_dates: [{ certification: '' }] },
          ],
        },
      }
      expect((await detailsOf('movie', 'it', body))?.certification).toBe('PG')
    })

    it('has no rating when neither the region nor the US has one', async () => {
      const series = {
        ...SHOW_FULL,
        content_ratings: { results: [{ iso_3166_1: 'DE', rating: '16' }] },
      }
      const unrated = await detailsOf('series', 'it', series)
      expect(unrated?.certification).toBeNull()
      expect(unrated).not.toHaveProperty('certificationCountry')
      const movie = {
        ...MOVIE_FULL,
        release_dates: {
          results: [{ iso_3166_1: 'DE', release_dates: [{ certification: '16' }] }],
        },
      }
      expect((await detailsOf('movie', 'it', movie))?.certification).toBeNull()
    })

    it('keeps a Latin-script name and swaps a non-Latin one for the Latin original name', async () => {
      const body = {
        ...MOVIE_FULL,
        credits: {
          cast: [
            {
              id: 1,
              name: 'Zoë Müller',
              original_name: 'ゾエ',
              character: 'A',
              order: 0,
            },
            {
              id: 2,
              name: 'ミラ・サンプル',
              original_name: 'Mira Sample',
              character: 'B',
              order: 1,
            },
          ],
          crew: [
            {
              id: 3,
              name: 'ディレクタ',
              original_name: 'Dee Rector',
              job: 'Director',
            },
          ],
        },
      }
      const details = await detailsOf('movie', 'it', body)
      expect(details?.cast.map((person) => person.name)).toEqual(['Zoë Müller', 'Mira Sample'])
      expect(details?.directors.map((person) => person.name)).toEqual(['Dee Rector'])
    })

    it('keeps a non-Latin name, and the person, when the payload has no Latin alternative', async () => {
      const body = {
        ...MOVIE_FULL,
        credits: {
          cast: [
            {
              id: 2,
              name: 'ミラ・サンプル',
              original_name: 'ミラ・サンプル',
              character: 'B',
              order: 1,
            },
            { id: 4, name: 'ミラ', character: 'C', order: 2 },
          ],
          crew: [{ id: 3, name: 'ディレクタ', job: 'Director' }],
        },
      }
      const details = await detailsOf('movie', 'it', body)
      expect(details?.cast.map((person) => person.name)).toEqual(['ミラ・サンプル', 'ミラ'])
      expect(details?.directors.map((person) => person.name)).toEqual(['ディレクタ'])
    })

    it('gives an episode its guest stars and crew from the season call it already makes', async () => {
      const { fetch, calls } = fake({
        '/3/tv/1399': SHOW,
        '/3/tv/1399/season/1': {
          episodes: [
            {
              season_number: 1,
              episode_number: 1,
              name: 'Pilot',
              runtime: 52,
              guest_stars: [
                { id: 30, name: 'A Guest', character: 'Visitor', order: 2, profile_path: '/g.jpg' },
              ],
              crew: [{ id: 31, name: 'Ep Writer', job: 'Writer' }],
            },
          ],
        },
        '/3/tv/1399/season/0': { episodes: [] },
      })
      const list = await createTmdbProvider({ fetch, token: TOKEN }).episodes({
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
      expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
        '/3/tv/1399',
        '/3/tv/1399/season/0',
        '/3/tv/1399/season/1',
      ])
      expect(list[0]?.details).toMatchObject({
        runtimeMinutes: 52,
        writers: [{ id: 31, name: 'Ep Writer' }],
        guestStars: [
          {
            id: 30,
            name: 'A Guest',
            character: 'Visitor',
            order: 2,
            photo: 'https://image.tmdb.org/t/p/w185/g.jpg',
          },
        ],
      })
    })

    it('drops one malformed guest star and keeps the season and the other guests', async () => {
      const { fetch } = fake({
        '/3/tv/1399': SHOW,
        '/3/tv/1399/season/1': {
          episodes: [
            {
              season_number: 1,
              episode_number: 1,
              name: 'Pilot',
              guest_stars: [
                { id: 30, name: 'First Guest', character: 'A' },
                { name: 'No Id', character: 'B' },
                { id: 32, name: 'Third Guest', character: 'C' },
              ],
              crew: [{ name: 'No Id Writer', job: 'Writer' }],
            },
          ],
        },
        '/3/tv/1399/season/0': { episodes: [] },
      })
      const list = await createTmdbProvider({ fetch, token: TOKEN }).episodes({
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
      expect(list[0]?.title).toBe('Pilot')
      expect(list[0]?.details?.guestStars?.map((g) => g.id)).toEqual([30, 32])
    })

    it('reads the rating for the region of the language, US when it has none', () => {
      expect(tmdbRegionOf('it')).toBe('IT')
      expect(tmdbRegionOf('en-US')).toBe('US')
      expect(tmdbRegionOf('pt-BR')).toBe('BR')
      expect(tmdbRegionOf('xx')).toBe('US')
    })
  })

  describe('pacing and 429', () => {
    const answer = Buffer.from(JSON.stringify({ ...MOVIE }))

    it('paces the calls of every language view of one client as one stream', async () => {
      const sleeps: number[] = []
      const client = createTmdbClient({
        fetch: async () => answer,
        token: TOKEN,
        now: () => 0,
        sleep: async (ms) => void sleeps.push(ms),
      })
      await client.withLanguage('it').call('/search/tv', {})
      await client.withLanguage('de').call('/search/tv', {})
      await client.call('/search/tv', {})
      expect(sleeps).toEqual([TMDB_MIN_INTERVAL_MS, 2 * TMDB_MIN_INTERVAL_MS])
    })

    it('waits the Retry-After once and asks again', async () => {
      let asked = 0
      const sleeps: number[] = []
      const provider = createTmdbProvider({
        fetch: async () => {
          asked += 1
          if (asked === 1) throw new RateLimitedError(3000)
          return answer
        },
        token: TOKEN,
        now: () => 0,
        sleep: async (ms) => void sleeps.push(ms),
      })
      const match = await provider.lookup?.('movie', { tvdbId: null, imdbId: null, tmdbId: 603 })
      expect(match?.tmdbId).toBe(603)
      expect(asked).toBe(2)
      expect(sleeps).toContain(3000)
    })

    it('gives the item up, without waiting, when TMDB asks for longer than the bound', async () => {
      let asked = 0
      const sleeps: number[] = []
      const provider = createTmdbProvider({
        fetch: async () => {
          asked += 1
          throw new RateLimitedError(TMDB_MAX_RETRY_WAIT_MS + 1)
        },
        token: TOKEN,
        now: () => 0,
        sleep: async (ms) => void sleeps.push(ms),
      })
      await expect(
        provider.lookup?.('movie', { tvdbId: null, imdbId: null, tmdbId: 603 }),
      ).rejects.toBeInstanceOf(RateLimitedError)
      expect(asked).toBe(1)
      expect(sleeps.some((ms) => ms > TMDB_MAX_RETRY_WAIT_MS)).toBe(false)
    })

    it('fails the call after a second 429 instead of looping', async () => {
      let asked = 0
      const provider = createTmdbProvider({
        fetch: async () => {
          asked += 1
          throw new RateLimitedError(1)
        },
        token: TOKEN,
        now: () => 0,
        sleep: async () => {},
      })
      await expect(
        provider.lookup?.('movie', { tvdbId: null, imdbId: null, tmdbId: 603 }),
      ).rejects.toBeInstanceOf(RateLimitedError)
      expect(asked).toBe(2)
    })

    it('spaces requests at most 20 a second', async () => {
      const sleeps: number[] = []
      const provider = createTmdbProvider({
        fetch: async () => answer,
        token: TOKEN,
        now: () => 0,
        sleep: async (ms) => void sleeps.push(ms),
      })
      for (let i = 0; i < 3; i += 1) {
        await provider.lookup?.('movie', { tvdbId: null, imdbId: null, tmdbId: 603 })
      }
      expect(sleeps).toEqual([TMDB_MIN_INTERVAL_MS, 2 * TMDB_MIN_INTERVAL_MS])
    })
  })
})
