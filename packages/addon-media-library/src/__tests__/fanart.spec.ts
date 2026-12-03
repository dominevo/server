import { describe, expect, it } from 'vitest'
import { createFanartProvider, FANART_REJECTED } from '../fanart.js'
import { ProviderAuthError } from '../metadata.js'
import { fakeFetch } from './provider-fake.js'

const KEY = 'fanart-secret-key'
const NONE = { tvdbId: null, imdbId: null, tmdbId: null }
const MOVIE = {
  movieposter: [
    { url: 'https://f/de.jpg', lang: 'de', likes: '9' },
    { url: 'https://f/en-low.jpg', lang: 'en', likes: '1' },
    { url: 'https://f/en.jpg', lang: 'en', likes: '5' },
    { url: 'https://f/it.jpg', lang: 'it', likes: '2' },
  ],
  moviebackground: [{ url: 'https://f/bg.jpg', lang: '', likes: '3' }],
}

describe('fanart provider', () => {
  it('asks by tmdb id (else imdb) for a movie and by tvdb id for a series, with the key as a header', async () => {
    const { fetch, calls } = fakeFetch(() => ({}))
    const provider = createFanartProvider({ fetch, apiKey: KEY })
    await provider.images('movie', { ...NONE, tmdbId: 603, imdbId: 'tt1' })
    await provider.images('movie', { ...NONE, imdbId: 'tt1' })
    await provider.images('series', { ...NONE, tvdbId: 121361 })
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
      '/v3/movies/603',
      '/v3/movies/tt1',
      '/v3/tv/121361',
    ])
    for (const call of calls) {
      expect(call.init?.headers?.['api-key']).toBe(KEY)
      expect(call.url).not.toContain(KEY)
    }
  })

  it('never asks without the id it needs', async () => {
    const { fetch, calls } = fakeFetch(() => ({}))
    const provider = createFanartProvider({ fetch, apiKey: KEY })
    expect(await provider.images('series', { ...NONE, imdbId: 'tt1' })).toBeNull()
    expect(await provider.images('movie', { ...NONE, tvdbId: 5 })).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('prefers the item language, then English, then the first; the most liked wins', async () => {
    const { fetch } = fakeFetch(() => MOVIE)
    const ids = { ...NONE, tmdbId: 1 }
    const english = await createFanartProvider({ fetch, apiKey: KEY }).images('movie', ids)
    expect(english).toEqual({ poster: 'https://f/en.jpg', fanart: 'https://f/bg.jpg' })
    const italian = await createFanartProvider({ fetch, apiKey: KEY, language: 'it' }).images(
      'movie',
      ids,
    )
    expect(italian?.poster).toBe('https://f/it.jpg')
    const french = await createFanartProvider({ fetch, apiKey: KEY, language: 'fr' }).images(
      'movie',
      ids,
    )
    expect(french?.poster).toBe('https://f/en.jpg')
    const onlyDe = fakeFetch(() => ({ tvposter: [{ url: 'https://f/de.jpg', lang: 'de' }] }))
    expect(
      (
        await createFanartProvider({ fetch: onlyDe.fetch, apiKey: KEY }).images('series', {
          ...NONE,
          tvdbId: 1,
        })
      )?.poster,
    ).toBe('https://f/de.jpg')
  })

  it('answers null for a 404 or an empty answer, and an auth error for a 401', async () => {
    const provider = (code: number) =>
      createFanartProvider({ fetch: fakeFetch(() => code).fetch, apiKey: KEY })
    const ids = { ...NONE, tmdbId: 1 }
    expect(await provider(404).images('movie', ids)).toBeNull()
    expect(
      await createFanartProvider({ fetch: fakeFetch(() => ({})).fetch, apiKey: KEY }).images(
        'movie',
        ids,
      ),
    ).toBeNull()
    const error = await provider(401)
      .images('movie', ids)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderAuthError)
    expect(error instanceof Error && error.message).toBe(FANART_REJECTED)
    expect(String(error)).not.toContain(KEY)
  })
})
