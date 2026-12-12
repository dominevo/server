import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FollowService, MOVIE_LOOKUP_LIMIT } from '../follow-service.js'
import type { MetadataProvider } from '../metadata.js'
import { COLLECTIONS, FOLLOWED, ITEMS } from '../rows.js'
import type { TmdbClient } from '../tmdb.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const libraryRow = (fields: Record<string, unknown>): Record<string, unknown> => ({
  parentId: null,
  sortTitle: 'x',
  titleFold: 'x',
  year: null,
  seasonNumber: null,
  episodeNumber: null,
  overview: null,
  tvdbId: null,
  tmdbId: null,
  imdbId: null,
  posterSource: null,
  fanartSource: null,
  sourceId: 'folder',
  filePath: null,
  topLevel: true,
  addedAt: 1,
  seenAt: 1,
  ...fields,
})

const followRow = (
  tmdbId: number,
  title: string,
  year: number | null,
): Record<string, unknown> => ({
  id: `tmdb-movie:${tmdbId}`,
  tmdbId,
  title,
  year,
  fromSeason: 1,
  createdAt: 1,
  kind: 'movie',
  releaseDate: '2020-01-01',
  releaseCheckedAt: 1,
})

describe('movie destination and lookup', () => {
  let real: RealDb
  let service: FollowService
  let roots: string[]
  let client: TmdbClient | null
  let searched: Array<{
    path: string
    query: Readonly<Record<string, string>> | undefined
  }>
  let hits: unknown[]
  let rawAnswer: unknown
  let log: ReturnType<typeof recordingLogger>

  beforeEach(async () => {
    real = await openRealDb()
    for (const declaration of COLLECTIONS) await real.db.declare(declaration)
    roots = ['/library/movies', '/library/other']
    searched = []
    hits = []
    rawAnswer = undefined
    log = recordingLogger()
    client = {
      language: 'en-US',
      withLanguage: () => {
        throw new Error('unused')
      },
      call: async (path, query) => {
        searched.push({ path, query })
        return rawAnswer === undefined ? { results: hits } : rawAnswer
      },
    }
    const provider: MetadataProvider = {
      id: 'tmdb',
      kinds: ['movie'],
      identify: async () => null,
      episodes: async () => [],
    }
    service = new FollowService({
      db: real.db,
      logger: log,
      now: () => 1,
      tmdb: async () => provider,
      seriesRoots: async () => ['/library/tv'],
      movieRoots: async () => roots,
      tmdbClient: async () => client,
      libraryRoots: async () => ['/library/movies'],
      rescan: () => true,
    })
  })
  afterEach(() => {
    service.dispose()
    real.close()
  })

  const follow = (tmdbId: number, title: string, year: number | null): Promise<unknown> =>
    real.db.upsertMany(FOLLOWED, ['id'], [followRow(tmdbId, title, year)])

  describe('movieDestination', () => {
    it('uses the folder of the library item that already holds the file', async () => {
      await follow(10, 'Heat', 1995)
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [
          libraryRow({
            id: 'm1',
            kind: 'movie',
            title: 'Heat',
            tmdbId: 10,
            filePath: '/library/other/Heat Director Cut/heat.mkv',
          }),
        ],
      )
      expect(await service.movieDestination(10)).toEqual({
        path: '/library/other/Heat Director Cut',
      })
    })

    it('does not return a root itself for a file loose in it: the movie gets its own folder', async () => {
      await follow(16, 'Loose', 2010)
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [
          libraryRow({
            id: 'm4',
            kind: 'movie',
            title: 'Loose',
            tmdbId: 16,
            filePath: '/library/other/loose.mkv',
          }),
        ],
      )
      expect(await service.movieDestination(16)).toEqual({ path: '/library/movies/Loose (2010)' })
    })

    it('builds <first movie root>/<Title (Year)> for a movie not in the library, sanitised', async () => {
      await follow(11, 'Face/Off: Redux?', 1997)
      expect(await service.movieDestination(11)).toEqual({
        path: '/library/movies/FaceOff Redux (1997)',
      })
    })

    it('leaves the year out when it is unknown', async () => {
      await follow(12, 'Untitled', null)
      expect(await service.movieDestination(12)).toEqual({
        path: '/library/movies/Untitled',
      })
    })

    it('ignores a library row of the same TMDB id that has no file', async () => {
      await follow(13, 'Ghost', 2001)
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [
          libraryRow({
            id: 'm2',
            kind: 'movie',
            title: 'Ghost',
            tmdbId: 13,
            filePath: null,
          }),
        ],
      )
      expect((await service.movieDestination(13)).path).toBe('/library/movies/Ghost (2001)')
    })

    it('refuses a movie that is not followed, even when the library holds it', async () => {
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [
          libraryRow({
            id: 'm3',
            kind: 'movie',
            title: 'X',
            tmdbId: 14,
            filePath: '/library/movies/X/x.mkv',
          }),
        ],
      )
      await expect(service.movieDestination(14)).rejects.toThrow(/^not-followed:/)
    })

    it('refuses with no-movie-root when no folder is configured and the movie is not on disk', async () => {
      roots = []
      await follow(15, 'Alien', 1979)
      await expect(service.movieDestination(15)).rejects.toThrow(/^no-movie-root:/)
    })
  })

  describe('lookupMovies', () => {
    it('maps TMDB hits and marks the followed ones', async () => {
      await follow(20, 'Heat', 1995)
      hits = [
        {
          id: 20,
          title: 'Heat',
          release_date: '1995-12-15',
          overview: ' A thief. ',
          poster_path: '/h.jpg',
        },
        {
          id: 21,
          title: 'Heat 2',
          release_date: '',
          overview: '',
          poster_path: null,
        },
      ]
      const found = await service.lookupMovies({ term: 'heat' })
      expect(searched).toEqual([
        {
          path: '/search/movie',
          query: { query: 'heat', include_adult: 'false' },
        },
      ])
      expect(found).toEqual([
        {
          tmdbId: 20,
          title: 'Heat',
          year: 1995,
          overview: 'A thief.',
          posterPath: 'https://image.tmdb.org/t/p/w185/h.jpg',
          followed: true,
        },
        {
          tmdbId: 21,
          title: 'Heat 2',
          year: null,
          overview: null,
          posterPath: null,
          followed: false,
        },
      ])
    })

    it('caps the answer', async () => {
      hits = Array.from({ length: 30 }, (_, i) => ({
        id: i + 1,
        title: `M${i}`,
      }))
      expect(await service.lookupMovies({ term: 'm' })).toHaveLength(MOVIE_LOOKUP_LIMIT)
    })

    it('logs and refuses with tmdb-unavailable on a malformed TMDB answer', async () => {
      rawAnswer = { results: 'not a list' }
      await expect(service.lookupMovies({ term: 'x' })).rejects.toThrow(/^tmdb-unavailable:/)
      expect(
        log.lines.some(
          (l) => l.level === 'warn' && l.message.includes('movie search answer unreadable'),
        ),
      ).toBe(true)
    })

    it('refuses with tmdb-not-configured when there is no token', async () => {
      client = null
      await expect(service.lookupMovies({ term: 'heat' })).rejects.toThrow(/^tmdb-not-configured:/)
    })
  })

  describe('searchSeries', () => {
    it('maps TMDB series hits with the poster and marks the followed ones', async () => {
      await real.db.upsertMany(
        FOLLOWED,
        ['id'],
        [{ ...followRow(30, 'Dark', 2017), id: 'tmdb:30', kind: 'series' }],
      )
      hits = [
        {
          id: 30,
          name: 'Dark',
          first_air_date: '2017-12-01',
          overview: ' Time. ',
          poster_path: '/d.jpg',
        },
        { id: 31, name: 'Dark 2', first_air_date: '', overview: '', poster_path: null },
        { id: 20, name: 'A movie id', poster_path: null },
      ]
      const found = await service.searchSeries({ term: 'dark' })
      expect(searched).toEqual([
        { path: '/search/tv', query: { query: 'dark', include_adult: 'false' } },
      ])
      expect(found.slice(0, 2)).toEqual([
        {
          tmdbId: 30,
          title: 'Dark',
          year: 2017,
          overview: 'Time.',
          posterPath: 'https://image.tmdb.org/t/p/w185/d.jpg',
          followed: true,
        },
        {
          tmdbId: 31,
          title: 'Dark 2',
          year: null,
          overview: null,
          posterPath: null,
          followed: false,
        },
      ])
    })

    it('does not count a followed movie as a followed series', async () => {
      await follow(20, 'Heat', 1995)
      hits = [{ id: 20, name: 'Heat series' }]
      expect((await service.searchSeries({ term: 'heat' }))[0]?.followed).toBe(false)
    })

    it('caps the answer', async () => {
      hits = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: `S${i}` }))
      expect(await service.searchSeries({ term: 's' })).toHaveLength(MOVIE_LOOKUP_LIMIT)
    })

    it('refuses with tmdb-unavailable on a malformed TMDB answer', async () => {
      rawAnswer = { results: 'not a list' }
      await expect(service.searchSeries({ term: 'x' })).rejects.toThrow(/^tmdb-unavailable:/)
    })

    it('refuses with tmdb-not-configured when there is no token', async () => {
      client = null
      await expect(service.searchSeries({ term: 'dark' })).rejects.toThrow(/^tmdb-not-configured:/)
    })
  })
})
