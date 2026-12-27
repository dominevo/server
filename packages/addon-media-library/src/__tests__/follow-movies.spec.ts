import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FOLLOW_REFRESH_MS, FollowService, type SeesTitle } from '../follow-service.js'
import type { MetadataProvider, ProviderMatch } from '../metadata.js'
import { COLLECTIONS, FOLLOWED, ITEMS } from '../rows.js'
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
  /** The home release TMDB answers per TMDB id; an Error throws; absent is `null`. */
  let releases: Map<number, string | null | Error>
  /** The day in cinemas, the same way. */
  let cinemas: Map<number, string>
  /** Whether refreshes that can wait do. */
  let isBusy: boolean
  let log: ReturnType<typeof recordingLogger>
  let releaseCalls: number
  /** The TMDB ids a title search finds. */
  let found: readonly number[]

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    real = await openRealDb()
    for (const declaration of COLLECTIONS) await real.db.declare(declaration)
    clock = NOW
    releases = new Map()
    cinemas = new Map()
    isBusy = false
    log = recordingLogger()
    releaseCalls = 0
    found = []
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
      movieDates: async (match: ProviderMatch) => {
        releaseCalls += 1
        const answer = releases.get(Number(match.remoteId))
        if (answer instanceof Error) throw answer
        return {
          homeDate: answer ?? null,
          cinemaDate: cinemas.get(Number(match.remoteId)) ?? null,
        }
      },
    }
    service = new FollowService({
      db: real.db,
      logger: log,
      now: () => clock,
      tmdb: async () => provider,
      seriesRoots: async () => ['/library/tv'],
      movieRoots: async () => ['/library/movies'],
      tmdbClient: async () => ({
        language: 'en-US',
        call: async () => ({ results: found.map((id) => ({ id, title: `movie ${id}` })) }),
        withLanguage: () => {
          throw new Error('not used here')
        },
      }),
      libraryRoots: async () => ['/library/tv'],
      rescan: () => true,
      gate: {
        backlogVerdict: () => (isBusy ? { open: false, reason: 'playing' } : { open: true }),
      },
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
        release: 'home',
        hasFile: false,
      },
    ])
  })

  it('a movie in cinemas is not out: neither wanted nor missing, whatever the date', async () => {
    cinemas.set(1, day(-60)) // in cinemas long since, no home date known
    cinemas.set(2, day(-60))
    releases.set(2, day(20)) // the home date is still ahead
    cinemas.set(3, day(-60))
    releases.set(3, day(-1)) // out at home
    for (const tmdbId of [1, 2, 3]) await service.followMovie({ tmdbId })
    expect((await service.wanted({})).map((entry) => entry.tmdbId)).toEqual([3])
    const held = await service.heldCalendar()
    const missing = await held.missing({ from: day(-90), to: day(0), afterDays: 3 })
    expect(missing.map(({ entry }) => entry.followId)).toEqual(['tmdb-movie:3'])
    expect((await service.listFollowed())[0]).toMatchObject({
      releaseDate: null,
      cinemaDate: day(-60),
    })
  })

  it('the calendar has both days of a movie, each by its name, and one day once', async () => {
    cinemas.set(1, day(2))
    releases.set(1, day(8))
    cinemas.set(2, day(3))
    cinemas.set(3, day(4))
    releases.set(3, day(4))
    for (const tmdbId of [1, 2, 3]) await service.followMovie({ tmdbId })
    const entries = await service.calendar({ days: 10 })
    expect(
      entries.map((entry) =>
        entry.kind === 'movie' ? [entry.followId, entry.release, entry.releaseDate] : [],
      ),
    ).toEqual([
      ['tmdb-movie:1', 'cinema', day(2)],
      ['tmdb-movie:2', 'cinema', day(3)],
      ['tmdb-movie:3', 'home', day(4)],
      ['tmdb-movie:1', 'home', day(8)],
    ])
  })

  it('a movie held from before the two dates were told apart is not out until it is read again', async () => {
    const before = { id: 'tmdb-movie:5', tmdbId: 5, title: 'Old', year: 2024, kind: 'movie' }
    await real.db.upsertMany(FOLLOWED, ['id'], [{ ...before, fromSeason: 1, createdAt: 1 }])
    expect(await service.wanted({})).toEqual([])
    expect((await service.datedFollows())[0]).toMatchObject({ checkedAt: null })
    // Also while somebody watches: until it is read the movie is in no list.
    isBusy = true
    cinemas.set(5, day(-10))
    releases.set(5, day(-1))
    await service.sweep()
    await service.settled()
    expect(await service.wanted({})).toMatchObject([{ followId: 'tmdb-movie:5' }])
    const [dated] = await service.datedFollows()
    expect(dated?.checkedAt).toBe(clock)
    expect(await dated?.parts()).toMatchObject([
      { date: day(-1) },
      { date: day(-10), isCinema: true },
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

  it('a movie with any hidden copy is in no list and no search of that person, and in those of the others', async () => {
    for (const [id, date] of [
      [1, day(-1)],
      [2, day(-1)],
      [3, day(5)],
      [4, day(5)],
    ] as const) {
      releases.set(id, date)
      await service.followMovie({ tmdbId: id })
    }
    found = [1, 2, 3, 4]
    const copy = (id: string, tmdbId: number) =>
      libraryRow({ id, kind: 'movie', title: id, tmdbId })
    // Movies 1 and 3 have two copies: the hidden one is the second, not the one a follow is linked to.
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [copy('a:1', 1), copy('b:1', 1), copy('a:2', 2), copy('a:3', 3), copy('b:3', 3)],
    )
    const linked = (await service.listFollowed()).map((entry) => entry.libraryItemId)
    expect(linked).toEqual(['a:1', 'a:2', 'a:3', null])
    const reads = async (sees?: SeesTitle) => ({
      followed: (await service.listFollowed(sees)).map((entry) => entry.tmdbId),
      wanted: (await service.wanted({}, sees)).map((entry) => entry.tmdbId),
      calendar: (await service.calendar({ days: 10 }, sees)).map((entry) => entry.followId),
      found: (await service.lookupMovies({ term: 'movie' }, sees)).map((hit) => hit.tmdbId),
    })
    expect(await reads((copies) => copies.every((row) => !row.id.startsWith('b:')))).toEqual({
      followed: [2, 4],
      wanted: [2],
      calendar: ['tmdb-movie:4'],
      found: [2, 4],
    })
    const all = {
      followed: [1, 2, 3, 4],
      wanted: [1, 2],
      calendar: ['tmdb-movie:3', 'tmdb-movie:4'],
      found: [1, 2, 3, 4],
    }
    expect(await reads(() => true)).toEqual(all)
    expect(await reads()).toEqual(all)
  })

  it('a home date that is learned after its day is waited for from then', async () => {
    cinemas.set(1, day(-60))
    releases.set(1, null)
    releases.set(2, day(-400)) // out long before it was followed
    for (const tmdbId of [1, 2]) await service.followMovie({ tmdbId })
    const learnedAt = clock + 4 * DAY_MS
    clock = learnedAt
    releases.set(1, day(0))
    await service.sweep()
    await service.settled()
    const { missing } = await service.heldCalendar()
    const asked = async (from: number, to: number) =>
      (await missing({ from: day(from), to: day(to), afterDays: 3 })).map(
        ({ entry, waitedFrom }) => [entry.followId, waitedFrom],
      )
    expect(await asked(-10, 3)).toEqual([])
    expect(await asked(4, 4)).toEqual([['tmdb-movie:1', day(4)]])
    expect(await asked(-400, -400)).toEqual([['tmdb-movie:2', day(-400)]])
  })

  it('a movie the provider does not answer for is asked every hour for a day, then daily, and said once', async () => {
    releases.set(1, new Error('HTTP 404'))
    await service.followMovie({ tmdbId: 1 })
    const HOUR = 3_600_000
    const triesOver = async (hours: number) => {
      const before = releaseCalls
      for (let i = 0; i < hours; i += 1) {
        clock += HOUR
        await service.sweep()
        await service.settled()
      }
      return releaseCalls - before
    }
    expect(await triesOver(23)).toBe(23)
    expect(await triesOver(72)).toBe(3)
    const failures = () => log.lines.filter(({ message }) => message.includes('refresh failed'))
    expect(failures()).toHaveLength(1)
    // It passed while nobody answered: who waits is told, from now.
    releases.set(1, day(2))
    expect(await triesOver(24)).toBe(1)
    const [follow] = await service.listFollowed()
    expect(follow).toMatchObject({ releaseDate: day(2) })
    releases.set(1, new Error('HTTP 404'))
    await triesOver(48)
    expect(failures()).toHaveLength(2)
  })

  it('unfollow removes a movie follow, and a movie id is not a series for followEpisodes', async () => {
    releases.set(9, day(-1))
    await service.followMovie({ tmdbId: 9 })
    await expect(service.followEpisodes('tmdb-movie:9')).rejects.toThrow(/not-a-series/)
    expect(await service.unfollow('tmdb-movie:9')).toEqual({ removed: true })
    expect(await service.listFollowed()).toEqual([])
  })
})
