import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FOLLOW_REFRESH_MS, FollowService } from '../follow-service.js'
import type { MetadataProvider, ProviderMatch } from '../metadata.js'
import { COLLECTIONS, ITEMS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const NOW = new Date(2026, 5, 15, 12, 0).getTime()
const DAY_MS = 86_400_000
const day = (offset: number): string => {
  const date = new Date(NOW + offset * DAY_MS)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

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

describe('followed movies', () => {
  let real: RealDb
  let service: FollowService
  let clock: number
  /** The release date TMDB answers per TMDB id; an Error throws; absent is `null`. */
  let releases: Map<number, string | null | Error>
  let releaseCalls: number

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    real = await openRealDb()
    for (const declaration of COLLECTIONS) await real.db.declare(declaration)
    clock = NOW
    releases = new Map()
    releaseCalls = 0
    const provider: MetadataProvider = {
      id: 'tmdb',
      kinds: ['series', 'movie'],
      identify: async () => null,
      lookup: async (kind, ids) =>
        ids.tmdbId === null || ids.tmdbId === 404
          ? null
          : ({
              providerId: 'tmdb',
              remoteId: String(ids.tmdbId),
              title: `${kind} ${ids.tmdbId}`,
              year: 2024,
              overview: null,
              tvdbId: null,
              tmdbId: ids.tmdbId,
              imdbId: null,
              poster: null,
              fanart: null,
            } satisfies ProviderMatch),
      episodes: async () => [],
      movieReleaseDate: async (match: ProviderMatch) => {
        releaseCalls += 1
        const answer = releases.get(Number(match.remoteId))
        if (answer instanceof Error) throw answer
        return answer ?? null
      },
    }
    service = new FollowService({
      db: real.db,
      logger: recordingLogger(),
      now: () => clock,
      tmdb: async () => provider,
      seriesRoots: async () => ['/library/tv'],
      movieRoots: async () => ['/library/movies'],
      tmdbClient: async () => null,
      libraryRoots: async () => ['/library/tv'],
      rescan: () => true,
    })
  })
  afterEach(() => {
    service.dispose()
    real.close()
    vi.useRealTimers()
  })

  it('follows a movie by TMDB id, once: a second follow keeps the first and writes no duplicate', async () => {
    releases.set(10, day(-3))
    const first = await service.followMovie({ tmdbId: 10 })
    expect(first).toMatchObject({
      kind: 'movie',
      id: 'tmdb-movie:10',
      tmdbId: 10,
      title: 'movie 10',
      releaseDate: day(-3),
      hasFile: false,
      libraryItemId: null,
    })
    clock += 1000
    const again = await service.followMovie({ tmdbId: 10 })
    expect(again.createdAt).toBe(first.createdAt)
    expect((await service.listFollowed()).filter((entry) => entry.kind === 'movie')).toHaveLength(1)
    await expect(service.followMovie({ tmdbId: 404 })).rejects.toThrow(/tmdb-not-found/)
  })

  it('listFollowed carries the poster path of the linked library movie, null without a library item or a poster', async () => {
    releases.set(21, day(-1))
    releases.set(22, day(-1))
    releases.set(23, day(-1))
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        libraryRow({
          id: 'folder:m:21',
          kind: 'movie',
          title: 'A',
          tmdbId: 21,
          posterSource: 'x',
        }),
        libraryRow({
          id: 'folder:m:22',
          kind: 'movie',
          title: 'B',
          tmdbId: 22,
        }),
      ],
    )
    for (const tmdbId of [21, 22, 23]) await service.followMovie({ tmdbId })
    const byId = new Map(
      (await service.listFollowed()).flatMap((entry) =>
        entry.kind === 'movie' ? [[entry.id, entry.posterPath] as const] : [],
      ),
    )
    expect(byId.get('tmdb-movie:21')).toBe('/addon/media-library/img/folder:m:21/poster')
    expect(byId.get('tmdb-movie:22')).toBeNull()
    expect(byId.get('tmdb-movie:23')).toBeNull()
  })

  it('wanted is a released movie with no file: a file in the library, or a date still ahead, leaves it out', async () => {
    releases.set(1, day(-1)) // released, no file: wanted
    releases.set(2, day(-9)) // released, filed: not wanted
    releases.set(3, day(5)) // not out yet: not wanted
    releases.set(4, null) // no date known: not wanted
    releases.set(5, day(0)) // out today: wanted
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        libraryRow({
          id: 'folder:m:2',
          kind: 'movie',
          title: 'Two',
          tmdbId: 2,
          filePath: '/m/two.mkv',
        }),
        // An arr row for movie 1 that has no file does not count as the file.
        libraryRow({
          id: 'arr-movies:m:1',
          kind: 'movie',
          title: 'One',
          tmdbId: 1,
          sourceId: 'arr-movies',
        }),
      ],
    )
    for (const id of [1, 2, 3, 4, 5]) await service.followMovie({ tmdbId: id })
    const wanted = await service.wanted({})
    expect(wanted.map((entry) => entry.kind === 'movie' && entry.tmdbId)).toEqual([1, 5])
    expect(wanted[0]).toMatchObject({
      kind: 'movie',
      releaseDate: day(-1),
      title: 'movie 1',
    })
    expect((await service.wanted({ limit: 1 })).length).toBe(1)
    const followed = await service.listFollowed()
    expect(followed.find((entry) => entry.tmdbId === 2)).toMatchObject({
      kind: 'movie',
      hasFile: true,
      libraryItemId: 'folder:m:2',
    })
  })

  it('the calendar lists a movie releasing after today within the days, beside nothing else', async () => {
    releases.set(3, day(5))
    releases.set(6, day(40))
    releases.set(7, day(-2))
    for (const id of [3, 6, 7]) await service.followMovie({ tmdbId: id })
    const calendar = await service.calendar({ days: 10 })
    expect(calendar).toEqual([
      {
        kind: 'movie',
        followId: 'tmdb-movie:3',
        title: 'movie 3',
        year: 2024,
        releaseDate: day(5),
        hasFile: false,
      },
    ])
  })

  it('the daily sweep fetches a release date again: a movie that was dateless becomes wanted', async () => {
    releases.set(8, null)
    await service.followMovie({ tmdbId: 8 })
    expect(await service.wanted({})).toEqual([])
    releases.set(8, day(-1))
    await service.sweep()
    await service.settled()
    expect(await service.wanted({})).toEqual([])
    clock += FOLLOW_REFRESH_MS
    await service.sweep()
    await service.settled()
    expect((await service.wanted({})).map((entry) => entry.followId)).toEqual(['tmdb-movie:8'])
    // A failed fetch keeps the date held.
    releases.set(8, new Error('HTTP 500'))
    clock += FOLLOW_REFRESH_MS
    const calls = releaseCalls
    await service.sweep()
    await service.settled()
    expect(releaseCalls).toBeGreaterThan(calls)
    expect((await service.wanted({})).map((entry) => entry.followId)).toEqual(['tmdb-movie:8'])
  })

  it('unfollow removes a movie follow, and a movie id is not a series for followEpisodes', async () => {
    releases.set(9, day(-1))
    await service.followMovie({ tmdbId: 9 })
    await expect(service.followEpisodes('tmdb-movie:9')).rejects.toThrow(/not-a-series/)
    expect(await service.unfollow('tmdb-movie:9')).toEqual({ removed: true })
    expect(await service.listFollowed()).toEqual([])
  })
})
