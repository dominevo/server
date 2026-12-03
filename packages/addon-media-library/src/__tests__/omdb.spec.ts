import { describe, expect, it } from 'vitest'
import { ProviderAuthError } from '../metadata.js'
import { createOmdbProvider, OMDB_REJECTED } from '../omdb.js'
import { fakeFetch, type FakeCall } from './provider-fake.js'

const KEY = 'omdb-secret-key'
const NONE = { tvdbId: null, imdbId: null, tmdbId: null }
const q = (call: FakeCall) => new URL(call.url).searchParams

const DUNE = {
  Response: 'True',
  Title: 'Dune',
  Year: '2021',
  Plot: 'Sand.',
  Poster: 'https://img/dune.jpg',
  imdbID: 'tt1160419',
}
const SHOW = {
  Response: 'True',
  Title: 'Beta',
  Year: '2011–2019',
  Plot: 'N/A',
  Poster: 'N/A',
  imdbID: 'tt0944947',
  totalSeasons: '2',
}

function server(over: (call: FakeCall) => unknown | undefined = () => undefined) {
  return fakeFetch((call) => {
    const custom = over(call)
    if (custom !== undefined) return custom
    const params = q(call)
    if (params.get('s') === 'Dune')
      return {
        Response: 'True',
        Search: [
          { Title: 'Dune', Year: '2021', imdbID: 'tt1160419' },
          { Title: 'Dune', Year: '1984', imdbID: 'tt0087182' },
          { Title: 'Dune Drifter', Year: '2020', imdbID: 'tt1' },
        ],
      }
    if (params.get('s') === 'Beta')
      return {
        Response: 'True',
        Search: [{ Title: 'Beta', Year: '2011–2019', imdbID: 'tt0944947' }],
      }
    if (params.get('Season') === '1')
      return {
        Response: 'True',
        Episodes: [
          { Title: 'Pilot', Episode: '1' },
          { Title: 'x', Episode: 'N/A' },
        ],
      }
    if (params.get('Season') === '2')
      return { Response: 'True', Episodes: [{ Title: 'Return', Episode: '1' }] }
    if (params.get('i') === 'tt1160419') return DUNE
    if (params.get('i') === 'tt0944947') return SHOW
    return { Response: 'False', Error: 'Movie not found!' }
  })
}

describe('omdb provider', () => {
  it('identifies a movie by exact title and year and skips an N/A poster', async () => {
    const { fetch } = server()
    const provider = createOmdbProvider({ fetch, apiKey: KEY })
    const match = await provider.identify('movie', 'Dune', 2021)
    expect(match).toEqual({
      providerId: 'omdb',
      remoteId: 'tt1160419',
      title: 'Dune',
      year: 2021,
      overview: 'Sand.',
      tvdbId: null,
      tmdbId: null,
      imdbId: 'tt1160419',
      poster: 'https://img/dune.jpg',
      fanart: null,
    })
    const show = await provider.identify('series', 'Beta', null)
    expect(show?.year).toBe(2011)
    expect(show?.overview).toBeNull()
    expect(show?.poster).toBeNull()
  })

  it('answers null for an ambiguous title and for a not-found one', async () => {
    const { fetch } = server()
    const provider = createOmdbProvider({ fetch, apiKey: KEY })
    expect(await provider.identify('movie', 'Dune', null)).toBeNull()
    expect(await provider.identify('movie', 'Nope', null)).toBeNull()
    expect(await provider.lookup?.('movie', { ...NONE, imdbId: 'tt0000000' })).toBeNull()
    expect(await provider.lookup?.('movie', NONE)).toBeNull()
  })

  it('looks up by imdb id and reads episode titles per season', async () => {
    const { fetch } = server()
    const provider = createOmdbProvider({ fetch, apiKey: KEY })
    const match = await provider.lookup?.('series', { ...NONE, imdbId: 'tt0944947' })
    expect(match?.title).toBe('Beta')
    const episodes = await provider.episodes(
      match ??
        (() => {
          throw new Error('no match')
        })(),
    )
    expect(episodes.map((entry) => [entry.season, entry.episode, entry.title])).toEqual([
      [1, 1, 'Pilot'],
      [2, 1, 'Return'],
    ])
  })

  it('turns an Invalid API key answer and a 401 into an auth error without the key', async () => {
    const answered = server(() => ({ Response: 'False', Error: 'Invalid API key!' }))
    const refused = server(() => 401)
    for (const { fetch } of [answered, refused]) {
      const error = await createOmdbProvider({ fetch, apiKey: KEY })
        .identify('movie', 'Dune', null)
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ProviderAuthError)
      expect(error instanceof Error && error.message).toBe(OMDB_REJECTED)
      expect(String(error)).not.toContain(KEY)
    }
  })

  it('never puts the key in an error message, even when the transport echoes the URL', async () => {
    const { fetch } = server((call) => {
      throw new Error(`socket hang up for ${call.url}`)
    })
    const error = await createOmdbProvider({ fetch, apiKey: KEY })
      .identify('movie', 'Dune', null)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).not.toContain(KEY)
    const limited = server(() => ({ Response: 'False', Error: `Request limit reached! ${KEY}` }))
    const second = await createOmdbProvider({ fetch: limited.fetch, apiKey: KEY })
      .identify('movie', 'Dune', null)
      .catch((e: unknown) => e)
    expect(second).toBeInstanceOf(Error)
    expect(String(second)).not.toContain(KEY)
  })
})
