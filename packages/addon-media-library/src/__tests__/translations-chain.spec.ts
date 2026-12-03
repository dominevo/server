import { describe, expect, it } from 'vitest'
import { DEFAULT_STEPS, enrichItems } from '../enrich.js'
import { MatchCache } from '../match-cache.js'
import { newItem } from '../new-item.js'
import type { RemoteFetch } from '../remote-fetch.js'
import type { LocalReader } from '../sidecars.js'
import { createTmdbProvider } from '../tmdb.js'
import { recordingLogger } from './helpers.js'

const EMPTY_READER: LocalReader = { list: async () => new Map(), nfo: async () => null }

const DETAILS = {
  id: 603,
  title: 'Matrix',
  release_date: '1999-03-30',
  overview: 'Base text from TMDB.',
  poster_path: '/p.jpg',
  translations: {
    translations: [{ iso_639_1: 'fr', data: { title: 'Le Matrix', overview: 'Un pirate.' } }],
  },
}

function counting(): { fetch: RemoteFetch; calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    fetch: async (url) => {
      calls.push(new URL(url).pathname)
      return Buffer.from(JSON.stringify(DETAILS))
    },
  }
}

/** An item the arr app already described completely: nothing but the translations is missing. */
const ARR_ITEM = newItem({
  id: 'arr-movies:m:1',
  kind: 'movie',
  title: 'Arr Title',
  overview: 'Arr plot.',
  tmdbId: 603,
  posterSource: '/poster.jpg',
  sourceId: 'arr-movies',
  topLevel: true,
})

function run(cache: MatchCache, fetch: RemoteFetch, language?: string) {
  return enrichItems([ARR_ITEM], DEFAULT_STEPS, {
    reader: EMPTY_READER,
    providers: [createTmdbProvider({ fetch, token: 'tok' })],
    cache,
    logger: recordingLogger(),
    ...(language === undefined ? {} : { language }),
  })
}

describe('translations in the metadata chain', () => {
  it('an item the arr app fully described still gets its translations, and keeps the arr text', async () => {
    const { fetch, calls } = counting()
    const [item] = await run(new MatchCache(() => 0), fetch)
    expect(calls).toEqual(['/3/movie/603'])
    expect(item?.overview).toBe('Arr plot.')
    expect(item?.title).toBe('Arr Title')
    expect(item?.translations).toEqual({ fr: { title: 'Le Matrix', overview: 'Un pirate.' } })
  })

  it('a match cached before translations existed is asked again, once', async () => {
    const cache = new MatchCache(() => 0)
    cache.putMatch('tmdb:lookup:movie::' + ':603', {
      found: true,
      match: {
        providerId: 'tmdb',
        remoteId: '603',
        title: 'Matrix',
        year: 1999,
        overview: 'Old.',
        tvdbId: null,
        tmdbId: 603,
        imdbId: null,
        poster: null,
        fanart: null,
      },
    })
    const { fetch, calls } = counting()
    const [first] = await run(cache, fetch)
    expect(calls).toEqual(['/3/movie/603'])
    expect(first?.translations).toEqual({ fr: { title: 'Le Matrix', overview: 'Un pirate.' } })
    await run(cache, fetch)
    expect(calls).toEqual(['/3/movie/603'])
  })

  it('changing the base-text language asks again instead of serving the old language', async () => {
    const cache = new MatchCache(() => 0)
    const { fetch, calls } = counting()
    await run(cache, fetch, 'en')
    await run(cache, fetch, 'en')
    expect(calls).toHaveLength(1)
    await run(cache, fetch, 'it')
    expect(calls).toHaveLength(2)
  })
})
