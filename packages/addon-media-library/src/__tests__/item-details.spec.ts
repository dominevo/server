import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { enrichItems } from '../enrich.js'
import { MATCHES, MatchCache } from '../match-cache.js'
import { newItem } from '../new-item.js'
import { EMPTY_DETAILS, isPersonPhotoUrl } from '../item-details.js'
import type { MetadataProvider } from '../metadata.js'
import { LibraryStore } from '../library-store.js'
import type { RemoteFetch } from '../remote-fetch.js'
import { ITEMS } from '../rows.js'
import { scanLibrary } from '../scanner.js'
import { queryAll } from '../db.js'
import { createTmdbProvider } from '../tmdb.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MOVIE = 'arr-movies:m:7'
const SERIES = 'arr-series:s:1'
const EPISODE = 'arr-series:e:101'

const MOVIE_ANSWER = {
  id: 77,
  title: 'Gamma',
  release_date: '2019-01-01',
  overview: 'Plot.',
  poster_path: '/p.jpg',
  genres: [{ name: 'Azione' }],
  runtime: 101,
  credits: {
    cast: [{ id: 6384, name: 'Keanu Reeves', character: 'Neo', order: 0, profile_path: '/k.jpg' }],
    crew: [{ id: 9339, name: 'Lana', job: 'Director', profile_path: '/l.jpg' }],
  },
  release_dates: { results: [{ iso_3166_1: 'IT', release_dates: [{ certification: 'T' }] }] },
  videos: {
    results: [
      { site: 'YouTube', type: 'Clip', key: 'clip0000001', official: true, iso_639_1: 'it' },
      { site: 'Vimeo', type: 'Trailer', key: '123456', official: true, iso_639_1: 'it' },
      { site: 'YouTube', type: 'Trailer', key: 'english0001', official: true, iso_639_1: 'en' },
      { site: 'YouTube', type: 'Trailer', key: 'italian0001', official: false, iso_639_1: 'it' },
    ],
  },
}
const SHOW_ANSWER = {
  id: 100,
  name: 'The Alpha Show',
  first_air_date: '2020-01-01',
  overview: 'Show plot.',
  seasons: [{ season_number: 1 }],
  genres: [{ name: 'Dramma' }],
  content_ratings: { results: [{ iso_3166_1: 'IT', rating: '14' }] },
}
const SEASON_ANSWER = {
  episodes: [
    {
      season_number: 1,
      episode_number: 1,
      name: 'Pilot',
      overview: 'Pilot plot.',
      runtime: 47,
      guest_stars: [
        { id: 30, name: 'A Guest', character: 'Visitor', order: 1, profile_path: '/g.jpg' },
      ],
    },
  ],
}

describe('item details: fetched with the match, stored with the item, served as handles', () => {
  let real: RealDb
  let store: LibraryStore
  let fail = false
  let calls: string[] = []
  const logger = recordingLogger()

  const fetchTmdb: RemoteFetch = async (url) => {
    const path = new URL(url).pathname
    calls.push(path)
    if (fail) throw new Error('HTTP 500')
    const body: Record<string, unknown> = {
      '/3/movie/77': MOVIE_ANSWER,
      '/3/find/11': { movie_results: [], tv_results: [{ id: 100 }] },
      '/3/tv/100': SHOW_ANSWER,
      '/3/tv/100/season/1': SEASON_ANSWER,
    }
    const answer = body[path]
    if (answer === undefined) throw new Error('HTTP 404')
    return Buffer.from(JSON.stringify(answer))
  }
  const sources = {
    ...ARR_SOURCES,
    tmdbToken: 'tok',
    metadataSteps: ['local', 'arr', 'tmdb'] as const,
  }
  const scan = async (language = 'it') => {
    const rig = scanRig(real.db, logger)
    await scanLibrary(
      {
        ...rig.deps,
        language: async () => language,
        createTmdb: (token, lang) =>
          createTmdbProvider({ fetch: fetchTmdb, token, language: lang }),
      },
      { ...sources, metadataSteps: [...sources.metadataSteps] },
    )
  }

  beforeEach(async () => {
    real = await openRealDb()
    fail = false
    calls = []
    store = new LibraryStore(real.db, logger, () => 'it')
    await store.init()
  })
  afterEach(() => real.close())

  it('answers empty arrays and nulls for an item no source described', async () => {
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    expect(await store.getItemDetails('ann', MOVIE)).toEqual({
      itemId: MOVIE,
      genres: [],
      runtimeMinutes: null,
      certification: null,
      creators: [],
      directors: [],
      writers: [],
      cast: [],
      guestStars: [],
      trailerUrl: null,
    })
    expect(await store.getItemDetails('ann', 'arr-movies:m:404')).toBeNull()
  })

  it('stores genres, runtime, rating, crew and cast of a movie from ONE request, photos as img-plane handles', async () => {
    await scan()
    expect(calls.filter((path) => path === '/3/movie/77')).toHaveLength(1)
    const details = await store.getItemDetails('ann', MOVIE, 'it')
    expect(details).toMatchObject({
      genres: ['Azione'],
      runtimeMinutes: 101,
      certification: 'T',
      directors: [
        { id: 9339, name: 'Lana', photoPath: `/addon/media-library/img/${MOVIE}/person-9339` },
      ],
      cast: [
        {
          id: 6384,
          name: 'Keanu Reeves',
          character: 'Neo',
          order: 0,
          photoPath: `/addon/media-library/img/${MOVIE}/person-6384`,
        },
      ],
    })
    expect(JSON.stringify(details)).not.toContain('tmdb.org')
    expect(JSON.stringify({ ...details, trailerUrl: null })).not.toContain('https://')
  })

  it('names the trailer of a movie as the web page of the source, in the asked language first, from the same request', async () => {
    await scan()
    expect((await store.getItemDetails('ann', MOVIE))?.trailerUrl).toBe(
      'https://www.youtube.com/watch?v=italian0001',
    )
    expect((await store.getItemDetails('ann', SERIES))?.trailerUrl).toBeNull()
    expect(calls.filter((path) => path === '/3/movie/77')).toHaveLength(1)
  })

  it('a movie match cached before trailers were kept is asked again once; one without a trailer is not', async () => {
    const cache = new MatchCache(() => 0)
    const item = newItem({
      id: 'arr-movies:m:7',
      kind: 'movie',
      title: 'Gamma',
      sourceId: 'arr-movies',
      topLevel: true,
      tmdbId: 77,
    })
    const run = () =>
      enrichItems([item], ['arr', 'tmdb'], {
        reader: { list: async () => new Map(), nfo: async () => null },
        providers: [createTmdbProvider({ fetch: fetchTmdb, token: 'tok', language: 'en' })],
        cache,
        logger,
        language: 'en',
      })
    const old = {
      providerId: 'tmdb',
      remoteId: '77',
      title: 'Gamma',
      year: 2019,
      overview: 'Plot.',
      tvdbId: null,
      tmdbId: 77,
      imdbId: null,
      poster: null,
      fanart: null,
      translations: {},
      details: EMPTY_DETAILS,
    }
    const key = 'tmdb@en:lookup:movie:::77'
    cache.putMatch(key, { found: true, match: old })
    const [first] = await run()
    expect(calls).toEqual(['/3/movie/77'])
    expect(first?.details?.trailer).toBe('english0001')
    await run()
    expect(calls).toEqual(['/3/movie/77'])
    cache.putMatch(key, {
      found: true,
      match: { ...old, details: { ...EMPTY_DETAILS, trailer: null } },
    })
    await run()
    expect(calls).toEqual(['/3/movie/77'])
  })

  it('gives a series its rating and an episode its guest stars from the season answer already fetched', async () => {
    await scan()
    expect((await store.getItemDetails('ann', SERIES))?.certification).toBe('14')
    const episode = await store.getItemDetails('ann', EPISODE)
    expect(episode?.runtimeMinutes).toBe(47)
    expect(episode?.guestStars).toEqual([
      {
        id: 30,
        name: 'A Guest',
        character: 'Visitor',
        order: 1,
        photoPath: `/addon/media-library/img/${EPISODE}/person-30`,
      },
    ])
    expect(calls.filter((path) => path === '/3/tv/100/season/1')).toHaveLength(1)
  })

  it('serves a person’s photo only from the stored credits of that very item', async () => {
    await scan()
    expect(await store.imageSource('ann', MOVIE, 'person-6384')).toEqual([
      { kind: 'remote', url: 'https://image.tmdb.org/t/p/w185/k.jpg' },
    ])
    expect(await store.imageSource('ann', MOVIE, 'person-30')).toEqual([])
    expect(await store.imageSource('ann', EPISODE, 'person-6384')).toEqual([])
    expect(await store.imageSource('ann', MOVIE, 'person-1')).toEqual([])
  })

  it('keeps the stored details when a later fetch fails, and says so in the log', async () => {
    await scan()
    const before = await store.getItemDetails('ann', MOVIE)
    expect(before?.cast).toHaveLength(1)
    // The answers cached by the first scan are forgotten, so the provider is really asked again.
    const keys = (await queryAll(real.db, MATCHES, 'key')).map((row) => String(row['key']))
    await real.db.deleteWhere(MATCHES, { whereIn: { key: keys } })
    fail = true
    calls = []
    await scan()
    expect(calls.length).toBeGreaterThan(0)
    expect(await store.getItemDetails('ann', MOVIE)).toEqual(before)
    expect(await store.getItemDetails('ann', EPISODE)).toMatchObject({ runtimeMinutes: 47 })
    const stored = await store.queryItems({ where: { id: MOVIE } })
    expect(stored[0]?.details).not.toBeNull()
    expect(logger.lines.some((line) => line.message.includes('metadata provider failed'))).toBe(
      true,
    )
  })

  it('picks the genre language like item text: asked, then the server’s, then what the source held', async () => {
    await scan('it')
    expect((await store.getItemDetails('ann', MOVIE, 'it-IT'))?.genres).toEqual(['Azione'])
    expect((await store.getItemDetails('ann', MOVIE, 'en'))?.genres).toEqual(['Azione'])
    const english = new LibraryStore(real.db, logger, () => 'en')
    expect((await english.getItemDetails('ann', MOVIE, 'fr'))?.genres).toEqual(['Azione'])
    expect(await real.db.count(ITEMS)).toBeGreaterThan(0)
  })

  it('asks again once for a match cached before details were kept, then not again', async () => {
    const cache = new MatchCache(() => 0)
    const key = 'tmdb@en:lookup:movie:::77'
    const old = {
      providerId: 'tmdb',
      remoteId: '77',
      title: 'Gamma',
      year: 2019,
      overview: 'Plot.',
      tvdbId: null,
      tmdbId: 77,
      imdbId: null,
      poster: 'https://x.test/p.jpg',
      fanart: null,
      translations: {},
    }
    cache.putMatch(key, { found: true, match: old })
    const run = () =>
      enrichItems(
        [
          newItem({
            id: 'arr-movies:m:7',
            kind: 'movie',
            title: 'Gamma',
            sourceId: 'arr-movies',
            topLevel: true,
            tmdbId: 77,
            overview: 'Plot.',
            posterSource: '/MediaCover/7/poster.jpg',
          }),
        ],
        ['arr', 'tmdb'],
        {
          reader: { list: async () => new Map(), nfo: async () => null },
          providers: [createTmdbProvider({ fetch: fetchTmdb, token: 'tok', language: 'en' })],
          cache,
          logger,
          language: 'en',
        },
      )
    const [first] = await run()
    expect(calls).toEqual(['/3/movie/77'])
    expect(first?.details?.cast).toHaveLength(1)
    await run()
    expect(calls).toEqual(['/3/movie/77'])
  })

  it('serves a person’s photo only from the TMDB image host', async () => {
    await scan()
    const [row] = await store.queryItems({ where: { id: MOVIE } })
    const details = row?.details
    expect(details).toBeTruthy()
    if (row === undefined || details === null || details === undefined) return
    const cast = details.cast.map((entry) => ({
      ...entry,
      photo: 'https://evil.example.com/k.jpg',
    }))
    await real.db.upsertMany(ITEMS, ['id'], [{ ...row, details: { ...details, cast } }])
    expect(await store.imageSource('ann', MOVIE, 'person-6384')).toEqual([])
    expect((await store.getItemDetails('ann', MOVIE))?.cast[0]?.photoPath).toBeNull()
    expect(isPersonPhotoUrl('https://image.tmdb.org/t/p/w185/k.jpg')).toBe(true)
    expect(isPersonPhotoUrl('http://image.tmdb.org/t/p/w185/k.jpg')).toBe(false)
    expect(isPersonPhotoUrl('https://image.tmdb.org.evil.test/k.jpg')).toBe(false)
  })

  it('keeps a cached episode list that predates details when the re-ask fails', async () => {
    const cache = new MatchCache(() => 0)
    const provider: MetadataProvider = {
      id: 'tmdb',
      kinds: ['series'],
      providesDetails: true,
      async identify() {
        return {
          providerId: 'tmdb',
          remoteId: 'r1',
          title: 'Show',
          year: null,
          overview: 'Plot.',
          tvdbId: null,
          tmdbId: null,
          imdbId: null,
          poster: 'https://x.test/p.jpg',
          fanart: null,
          details: EMPTY_DETAILS,
        }
      },
      async episodes() {
        throw new Error('HTTP 500')
      },
    }
    cache.putEpisodes('tmdb:eps:r1', {
      episodes: [
        { season: 1, episode: 1, title: 'Cached title', overview: 'Cached plot.', still: null },
      ],
    })
    const reader = { list: async () => new Map(), nfo: async () => null }
    const items = await enrichItems(
      [
        newItem({
          id: 'folder:s:1',
          kind: 'series',
          title: 'Show',
          sourceId: 'folder',
          topLevel: true,
        }),
        newItem({
          id: 'folder:e:1',
          kind: 'episode',
          title: 'Episode 1',
          sourceId: 'folder',
          topLevel: false,
          parentId: 'folder:s:1',
          seasonNumber: 1,
          episodeNumber: 1,
          titlePlaceholder: true,
        }),
      ],
      ['tmdb'],
      { reader, providers: [provider], cache, logger },
    )
    expect(items.find((item) => item.id === 'folder:e:1')?.overview).toBe('Cached plot.')
  })
})
