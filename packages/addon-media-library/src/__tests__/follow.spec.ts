import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BacklogVerdict } from '../analysis-gate.js'
import { BACKLOG_RECHECK_MS } from '../analysis-lanes.js'
import {
  FOLLOW_REFRESH_MS,
  FollowService,
  type FollowDeps,
  type SeesTitle,
} from '../follow-service.js'
import type {
  MetadataProvider,
  ProviderEpisode,
  ProviderMatch,
  SeriesOutlook,
} from '../metadata.js'
import { COLLECTIONS, FOLLOWED, FOLLOWED_EPISODES, ITEMS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const NOW = new Date(2026, 5, 15, 12, 0).getTime()
const DAY_MS = 86_400_000
const SERIES = 'folder:s:aaa'
const TV_ROOT = '/library/tv'

const item = (fields: Record<string, unknown>): Record<string, unknown> => ({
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
  topLevel: false,
  addedAt: 1,
  seenAt: 1,
  ...fields,
})

const seriesRow = (id: string, title: string, tmdbId: number, year: number | null) =>
  item({ id, kind: 'series', title, tmdbId, year, topLevel: true })

const episodeRow = (
  series: string,
  season: number,
  episode: number,
  filePath: string | null,
): Record<string, unknown> =>
  item({
    id: `${series}:e:${season}x${episode}`,
    kind: 'episode',
    parentId: series,
    title: `E${season}x${episode}`,
    seasonNumber: season,
    episodeNumber: episode,
    filePath,
  })

const day = (offset: number): string => {
  const date = new Date(NOW + offset * DAY_MS)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const ep = (season: number, episode: number, airDate: string | undefined): ProviderEpisode => ({
  season,
  episode,
  title: `Title ${season}x${episode}`,
  overview: null,
  still: null,
  ...(airDate === undefined ? {} : { airDate }),
})

/** What a spec turns: the clock, the gate, TMDB, the roots; and what it counts. */
interface World {
  verdict: BacklogVerdict
  clock: number
  tmdbOn: boolean
  seriesRoots: string[]
  libraryRoots: string[]
  rescans: number
  episodeCalls: number
  readonly tmdbEpisodes: Map<number, ProviderEpisode[] | Error>
  outlook: SeriesOutlook | Error
}

describe('followed series', () => {
  let real: RealDb
  let service: FollowService
  let logger: ReturnType<typeof recordingLogger>
  let world: World

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    real = await openRealDb()
    for (const declaration of COLLECTIONS) await real.db.declare(declaration)
    logger = recordingLogger()
    world = {
      verdict: { open: true },
      clock: NOW,
      tmdbOn: true,
      seriesRoots: [TV_ROOT],
      libraryRoots: [TV_ROOT, '/library/other'],
      rescans: 0,
      episodeCalls: 0,
      tmdbEpisodes: new Map(),
      outlook: { ended: null, poster: null },
    }
    const provider: MetadataProvider = {
      id: 'tmdb',
      kinds: ['series'],
      identify: async () => null,
      lookup: async (_kind, ids) => {
        // A TVDB id resolves to the TMDB id 5000 + tvdb; TVDB 999 is unknown.
        const tmdbId =
          ids.tmdbId ?? (ids.tvdbId === null || ids.tvdbId === 999 ? null : 5000 + ids.tvdbId)
        return tmdbId === null || tmdbId === 404
          ? null
          : ({
              providerId: 'tmdb',
              remoteId: String(tmdbId),
              title: `Remote ${tmdbId}`,
              year: 2021,
              overview: null,
              tvdbId: null,
              tmdbId,
              imdbId: null,
              poster: null,
              fanart: null,
            } satisfies ProviderMatch)
      },
      episodes: async (match) => {
        world.episodeCalls += 1
        const answer = world.tmdbEpisodes.get(Number(match.remoteId))
        if (answer instanceof Error) throw answer
        return answer ?? []
      },
      seriesOutlook: async () => {
        if (world.outlook instanceof Error) throw world.outlook
        return world.outlook
      },
    }
    const deps: FollowDeps = {
      db: real.db,
      logger,
      now: () => world.clock,
      tmdb: async () => (world.tmdbOn ? provider : null),
      seriesRoots: async () => world.seriesRoots,
      movieRoots: async () => ['/library/movies'],
      tmdbClient: async () => null,
      libraryRoots: async () => world.libraryRoots,
      rescan: () => {
        world.rescans += 1
        return true
      },
      gate: { backlogVerdict: () => world.verdict },
    }
    service = new FollowService(deps)
  })
  afterEach(() => {
    service.dispose()
    real.close()
    vi.useRealTimers()
  })

  /** The series half of `wanted` / `calendar` / `listFollowed`: these specs are about series. */
  const wantedEpisodes = async (input: { limit?: number } = {}) =>
    (await service.wanted(input)).flatMap((entry) => (entry.kind === 'series' ? [entry] : []))
  const calendarEpisodes = async (input: { days: number }) =>
    (await service.calendar(input)).flatMap((entry) => (entry.kind === 'series' ? [entry] : []))
  const followedSeries = async () =>
    (await service.listFollowed()).flatMap((entry) => (entry.kind === 'series' ? [entry] : []))

  const library = async (rows: readonly Record<string, unknown>[]): Promise<void> => {
    await real.db.upsertMany(ITEMS, ['id'], rows)
  }

  it('follows a series on disk under its library id and fetches the aired-episode catalog', async () => {
    await library([seriesRow(SERIES, 'Alpha', 1399, 2011)])
    world.tmdbEpisodes.set(1399, [ep(1, 1, day(-30)), ep(1, 2, day(-23)), ep(1, 3, day(5))])
    const followed = await service.follow({ seriesId: SERIES })
    expect(followed).toMatchObject({
      id: SERIES,
      tmdbId: 1399,
      title: 'Alpha',
      year: 2011,
      fromSeason: 1,
      createdAt: NOW,
      libraryItemId: SERIES,
      missingCount: 2,
      nextAirDate: day(5),
      catalogRefreshedAt: NOW,
    })
    expect(await real.db.count(FOLLOWED)).toBe(1)
    expect(await real.db.count(FOLLOWED_EPISODES, { where: { followId: SERIES } })).toBe(3)
  })

  it('listFollowed carries the library poster path of a linked series, null for an unlinked or poster-less one', async () => {
    await library([
      {
        ...seriesRow(SERIES, 'Alpha', 1399, 2011),
        posterSource: 'https://img/a.jpg',
      },
      seriesRow('folder:s:bare', 'Bare', 1400, 2012),
    ])
    await service.follow({ seriesId: SERIES })
    await service.follow({ seriesId: 'folder:s:bare' })
    await service.follow({ tmdbId: 7777 })
    const byId = new Map((await followedSeries()).map((entry) => [entry.id, entry.posterPath]))
    expect(byId.get(SERIES)).toBe(`/addon/media-library/img/${SERIES}/poster`)
    expect(byId.get('folder:s:bare')).toBeNull()
    expect(byId.get('tmdb:7777')).toBeNull()
  })

  it('refuses what is not a followable series, and writes nothing', async () => {
    await library([
      { ...seriesRow('folder:s:ccc', 'Untagged', 0, null), tmdbId: null },
      episodeRow(SERIES, 1, 1, null),
    ])
    await expect(service.follow({ seriesId: 'folder:s:nope' })).rejects.toThrow(/not-a-series/)
    await expect(service.follow({ seriesId: `${SERIES}:e:1x1` })).rejects.toThrow(/not-a-series/)
    await expect(service.follow({ seriesId: 'folder:s:ccc' })).rejects.toThrow(/no-tmdb-id/)
    world.tmdbOn = false
    await expect(service.follow({ tmdbId: 77 })).rejects.toThrow(/tmdb-not-configured/)
    world.tmdbOn = true
    await expect(service.follow({ tmdbId: 404 })).rejects.toThrow(/tmdb-not-found/)
    expect(await real.db.count(FOLLOWED)).toBe(0)
  })

  it('follows a series that is not on disk by TMDB id, and finds it in the library once it lands', async () => {
    world.tmdbEpisodes.set(500, [ep(1, 1, day(-10)), ep(1, 2, day(-3))])
    const followed = await service.follow({ tmdbId: 500 })
    expect(followed).toMatchObject({
      id: 'tmdb:500',
      title: 'Remote 500',
      year: 2021,
      libraryItemId: null,
      missingCount: 2,
    })
    // The series then arrives on disk with one of the two episodes.
    await library([
      seriesRow('folder:s:new', 'Remote 500', 500, 2021),
      episodeRow('folder:s:new', 1, 1, `${TV_ROOT}/Remote 500 (2021)/Season 01/a.mkv`),
    ])
    const [now] = await followedSeries()
    expect(now).toMatchObject({
      id: 'tmdb:500',
      libraryItemId: 'folder:s:new',
      missingCount: 1,
    })
    expect((await wantedEpisodes()).map((entry) => `${entry.season}x${entry.episode}`)).toEqual([
      '1x2',
    ])
  })

  it('follows once per TMDB series: a second follow updates fromSeason, and a library id re-keys it', async () => {
    world.tmdbEpisodes.set(1399, [ep(1, 1, day(-9)), ep(2, 1, day(-8))])
    await service.follow({ tmdbId: 1399 })
    const again = await service.follow({ tmdbId: 1399, fromSeason: 2 })
    expect(again).toMatchObject({
      id: 'tmdb:1399',
      fromSeason: 2,
      createdAt: NOW,
    })
    expect(await real.db.count(FOLLOWED)).toBe(1)
    await library([seriesRow(SERIES, 'Alpha', 1399, 2011)])
    const moved = await service.follow({ seriesId: SERIES })
    expect(moved).toMatchObject({ id: SERIES, fromSeason: 2 })
    expect(await real.db.count(FOLLOWED)).toBe(1)
    expect(
      await real.db.count(FOLLOWED_EPISODES, {
        where: { followId: 'tmdb:1399' },
      }),
    ).toBe(0)
    expect(await real.db.count(FOLLOWED_EPISODES, { where: { followId: SERIES } })).toBe(2)
  })

  it('wanted is aired, from fromSeason, never season 0, and has no file in the library', async () => {
    await library([
      seriesRow(SERIES, 'Alpha', 1399, 2011),
      episodeRow(SERIES, 1, 1, `${TV_ROOT}/Alpha/Season 01/e1.mkv`),
      // An episode row the library lists without a file is still wanted.
      episodeRow(SERIES, 1, 2, null),
    ])
    world.tmdbEpisodes.set(1399, [
      ep(0, 1, day(-100)), // a special
      ep(1, 1, day(-50)), // on disk
      ep(1, 2, day(-40)), // listed, no file
      ep(1, 3, day(0)), // airs today: aired
      ep(1, 4, day(1)), // tomorrow: not yet
      ep(1, 5, undefined), // no date: not aired
      ep(2, 1, day(-30)),
      ep(2, 2, day(-20)),
    ])
    await service.follow({ seriesId: SERIES, fromSeason: 2 })
    expect((await wantedEpisodes()).map((entry) => `${entry.season}x${entry.episode}`)).toEqual([
      '2x1',
      '2x2',
    ])
    await service.follow({ seriesId: SERIES, fromSeason: 1 })
    const all = await wantedEpisodes()
    expect(all.map((entry) => `${entry.season}x${entry.episode}`)).toEqual([
      '1x2',
      '2x1',
      '2x2',
      '1x3',
    ])
    expect(all[0]).toEqual({
      kind: 'series',
      followId: SERIES,
      tmdbId: 1399,
      seriesTitle: 'Alpha',
      season: 1,
      episode: 2,
      title: 'Title 1x2',
      airDate: day(-40),
      // Specials excluded: 1x1..1x5 are 1..5, so 2x1 is 6 (undated rows count).
      absolute: 2,
    })
    expect(all.map((entry) => entry.absolute)).toEqual([2, 6, 7, 3])
    expect(await wantedEpisodes({ limit: 2 })).toHaveLength(2)
  })

  describe('what a series page lists as not in the library', () => {
    const absent = async (season: number, id = SERIES) => {
      const found = await service.absentEpisodes(id, season)
      return found === null
        ? null
        : {
            episodes: found.episodes.map((e) => `${e.seasonNumber}x${e.episodeNumber}:${e.state}`),
            seasons: found.seasons,
          }
    }

    it('is unknown, never an empty answer, for a series nobody follows or without a catalog', async () => {
      await library([seriesRow(SERIES, 'Alpha', 1399, 2011)])
      expect(await absent(1)).toBeNull()
      await service.follow({ seriesId: SERIES })
      expect(await absent(1)).toBeNull()
    })

    it('tells an aired episode without a file from one that has yet to air, with its title and date', async () => {
      await library([
        seriesRow(SERIES, 'Alpha', 1399, 2011),
        episodeRow(SERIES, 1, 1, `${TV_ROOT}/Alpha/Season 01/Alpha S01E01-E02.mkv`),
      ])
      world.tmdbEpisodes.set(1399, [
        ep(0, 1, day(-100)), // a special
        ep(1, 1, day(-50)), // on disk
        ep(1, 2, day(-40)), // in the same file
        ep(1, 3, day(-30)),
        ep(1, 4, day(0)), // airs today: not missing yet
        ep(1, 5, day(6)),
        ep(1, 6, undefined), // no date: unknown, so not listed
        ep(2, 1, day(90)),
      ])
      await service.follow({ seriesId: SERIES })
      expect(await absent(1)).toEqual({
        episodes: ['1x3:missing', '1x4:upcoming', '1x5:upcoming'],
        seasons: [
          { seasonNumber: 1, missing: 1, upcoming: 2 },
          { seasonNumber: 2, missing: 0, upcoming: 1 },
        ],
      })
      expect((await service.absentEpisodes(SERIES, 1))?.episodes[0]).toEqual({
        seasonNumber: 1,
        episodeNumber: 3,
        title: 'Title 1x3',
        airDate: day(-30),
        state: 'missing',
      })
    })

    it('reads the episodes of each copy of the series once', async () => {
      const twin = '00000000-0000-4000-8000-0000000000aa'
      await library([
        seriesRow(SERIES, 'Alpha', 1399, 2011),
        seriesRow(twin, 'Alpha again', 1399, 2011),
        episodeRow(SERIES, 1, 1, `${TV_ROOT}/Alpha/Season 01/e1.mkv`),
        episodeRow(twin, 1, 2, `${TV_ROOT}/Alpha again/Season 01/e2.mkv`),
      ])
      world.tmdbEpisodes.set(1399, [ep(1, 1, day(-50)), ep(1, 2, day(-40)), ep(1, 3, day(-30))])
      await service.follow({ seriesId: SERIES })
      const read = vi.spyOn(real.db, 'query')
      expect((await absent(1))?.episodes).toEqual(['1x3:missing'])
      const parents = read.mock.calls.flatMap(([, options]) => {
        const parent = options?.where?.['parentId']
        return parent === undefined ? [] : [parent]
      })
      expect(parents.toSorted()).toEqual([SERIES, twin].toSorted())
    })

    it('a season the household does not follow is not listed as missing', async () => {
      await library([seriesRow(SERIES, 'Alpha', 1399, 2011)])
      world.tmdbEpisodes.set(1399, [ep(1, 1, day(-50)), ep(2, 1, day(-20))])
      await service.follow({ seriesId: SERIES, fromSeason: 2 })
      expect((await absent(1))?.episodes).toEqual([])
      expect((await absent(2))?.episodes).toEqual(['2x1:missing'])
    })

    it('says nothing when the library numbers the series another way than the catalog', async () => {
      await library([
        seriesRow(SERIES, 'Alpha', 1399, 2011),
        episodeRow(SERIES, 1, 1, `${TV_ROOT}/Alpha/e1.mkv`),
        episodeRow(SERIES, 7, 3, `${TV_ROOT}/Alpha/e73.mkv`),
      ])
      world.tmdbEpisodes.set(1399, [ep(1, 1, day(-50)), ep(1, 2, day(-40))])
      await service.follow({ seriesId: SERIES })
      expect(await absent(1)).toBeNull()
    })

    it('an episode another copy of the series holds is not missing', async () => {
      await library([
        seriesRow(SERIES, 'Alpha', 1399, 2011),
        seriesRow('folder:s:copy', 'Alpha', 1399, 2011),
        episodeRow('folder:s:copy', 1, 2, `${TV_ROOT}/Alpha 4K/e2.mkv`),
      ])
      world.tmdbEpisodes.set(1399, [ep(1, 1, day(-50)), ep(1, 2, day(-40))])
      await service.follow({ seriesId: SERIES })
      expect((await absent(1))?.episodes).toEqual(['1x1:missing'])
      expect((await absent(1, 'folder:s:copy'))?.episodes).toEqual(['1x1:missing'])
    })
  })

  it('follows by TVDB id through TMDB find, and refuses an unknown one', async () => {
    world.tmdbEpisodes.set(5042, [ep(1, 1, day(-10))])
    const followed = await service.follow({ tvdbId: 42 })
    expect(followed).toMatchObject({ id: 'tmdb:5042', tmdbId: 5042 })
    expect(await wantedEpisodes()).toHaveLength(1)
    await expect(service.follow({ tvdbId: 999 })).rejects.toThrow(/tvdb-not-found/)
    world.tmdbOn = false
    await expect(service.follow({ tvdbId: 42 })).rejects.toThrow(/tmdb-not-configured/)
    expect(await followedSeries()).toHaveLength(1)
  })

  it('lookupSeries resolves a TVDB id read-only, reports followed, and refuses an unknown one', async () => {
    world.tmdbEpisodes.set(5042, [ep(1, 1, day(-10))])
    const before = await followedSeries()
    expect(before).toHaveLength(0)
    const first = await service.lookupSeries({ tvdbId: 42 })
    expect(first).toMatchObject({ tmdbId: 5042, followed: false })
    // Nothing was written: no follow row, no catalog row.
    expect(await followedSeries()).toHaveLength(0)
    expect(await wantedEpisodes()).toHaveLength(0)
    await service.follow({ tvdbId: 42 })
    expect(await service.lookupSeries({ tvdbId: 42 })).toMatchObject({
      tmdbId: 5042,
      followed: true,
    })
    expect(await followedSeries()).toHaveLength(1)
    await expect(service.lookupSeries({ tvdbId: 999 })).rejects.toThrow(/tvdb-not-found/)
  })

  it('followEpisodes lists the catalog with absolute numbers and the same has-a-file rule as wanted', async () => {
    await library([
      seriesRow(SERIES, 'Alpha', 1399, 2011),
      episodeRow(SERIES, 1, 1, `${TV_ROOT}/Alpha/Season 01/Alpha S01E01E02.mkv`),
    ])
    world.tmdbEpisodes.set(1399, [
      ep(0, 1, day(-100)),
      ep(1, 1, day(-50)),
      ep(1, 2, day(-40)),
      ep(1, 3, undefined),
      ep(2, 1, day(5)),
    ])
    await service.follow({ seriesId: SERIES })
    const rows = await service.followEpisodes(SERIES)
    expect(rows.map((row) => [row.season, row.episode, row.absolute, row.hasFile])).toEqual([
      [1, 1, 1, true],
      [1, 2, 2, true],
      [1, 3, 3, false],
      [2, 1, 4, false],
    ])
    expect(rows[3]).toEqual({
      season: 2,
      episode: 1,
      absolute: 4,
      title: 'Title 2x1',
      airDate: day(5),
      hasFile: false,
    })
    await expect(service.followEpisodes('nope')).rejects.toThrow(/unknown-follow/)
  })

  it('hasFile follows a long-running show whose library numbers each season from 1', async () => {
    const files = Array.from({ length: 70 }, (_unused, index) =>
      episodeRow(SERIES, 22, index + 1, `${TV_ROOT}/X/Season 22/X - S22E${index + 1}.mkv`),
    )
    await library([seriesRow(SERIES, 'X', 1399, 2011), ...files])
    world.tmdbEpisodes.set(
      1399,
      Array.from({ length: 67 }, (_unused, index) => ep(22, 1089 + index, day(-60))),
    )
    await service.follow({ seriesId: SERIES })
    const rows = await service.followEpisodes(SERIES)
    expect(rows.find((row) => row.episode === 1089)?.hasFile).toBe(true)
    expect(rows.find((row) => row.episode === 1155)?.hasFile).toBe(true)
  })

  it('hasFile ignores a season-0 special and a stray file of a season the show does not have', async () => {
    const catalog = Array.from({ length: 4 }, (_unused, season) =>
      [1, 2, 3].map((episode) => ep(season + 1, episode, day(-60))),
    ).flat()
    world.tmdbEpisodes.set(1399, catalog)
    await library([
      seriesRow(SERIES, 'X', 1399, 2011),
      episodeRow(SERIES, 0, 1, `${TV_ROOT}/X/Specials/X - S00E01.mkv`),
      episodeRow(SERIES, 5, 3, `${TV_ROOT}/X/Season 05/X - S05E03.mkv`),
    ])
    await service.follow({ seriesId: SERIES })
    const rows = await service.followEpisodes(SERIES)
    expect(rows.filter((row) => row.hasFile)).toEqual([])
  })

  it('hasFile marks nothing for a stray season file next to a partly downloaded season', async () => {
    world.tmdbEpisodes.set(
      1399,
      Array.from({ length: 4 }, (_unused, season) =>
        [1, 2, 3].map((episode) => ep(season + 1, episode, day(-60))),
      ).flat(),
    )
    await library([
      seriesRow(SERIES, 'X', 1399, 2011),
      episodeRow(SERIES, 1, 1, `${TV_ROOT}/X/Season 01/X - S01E01.mkv`),
      episodeRow(SERIES, 5, 3, `${TV_ROOT}/X/Season 05/X - S05E03.mkv`),
    ])
    await service.follow({ seriesId: SERIES })
    const rows = await service.followEpisodes(SERIES)
    expect(rows.filter((row) => row.hasFile).map((row) => [row.season, row.episode])).toEqual([
      [1, 1],
    ])
  })

  it('hasFile does not read a normally numbered season by position', async () => {
    world.tmdbEpisodes.set(
      1399,
      Array.from({ length: 10 }, (_unused, index) => ep(1, index + 3, day(-60))),
    )
    await library([
      seriesRow(SERIES, 'X', 1399, 2011),
      episodeRow(SERIES, 1, 1, `${TV_ROOT}/X/Season 01/X - S01E01.mkv`),
    ])
    await service.follow({ seriesId: SERIES })
    const rows = await service.followEpisodes(SERIES)
    expect(rows.filter((row) => row.hasFile)).toEqual([])
  })

  it('hasFile reads a split season through the absolute number, and a row with no file stays false', async () => {
    const files = [
      ...Array.from({ length: 28 }, (_unused, index) =>
        episodeRow(SERIES, 1, index + 1, `${TV_ROOT}/X/Season 01/X - S01E${index + 1}.mkv`),
      ),
      ...Array.from({ length: 10 }, (_unused, index) =>
        episodeRow(SERIES, 2, index + 1, `${TV_ROOT}/X/Season 02/X - S02E${index + 1}.mkv`),
      ),
    ]
    await library([seriesRow(SERIES, 'X', 1399, 2011), ...files])
    world.tmdbEpisodes.set(
      1399,
      Array.from({ length: 40 }, (_unused, index) => ep(1, index + 1, day(-60))),
    )
    await service.follow({ seriesId: SERIES })
    const rows = await service.followEpisodes(SERIES)
    const filed = (episode: number): boolean | undefined =>
      rows.find((row) => row.episode === episode)?.hasFile
    expect(filed(28)).toBe(true)
    expect(filed(29)).toBe(true)
    expect(filed(38)).toBe(true)
    expect(filed(39)).toBe(false)
    expect(filed(40)).toBe(false)
  })

  it('a multi-episode file covers its whole range, and a tag that is not a range covers one', async () => {
    await library([
      seriesRow(SERIES, 'Alpha', 1399, 2011),
      episodeRow(SERIES, 1, 1, `${TV_ROOT}/Alpha/Season 01/Alpha.S01E01E02.mkv`),
      episodeRow(SERIES, 1, 3, `${TV_ROOT}/Alpha/Season 01/Alpha.S01E03-E04.mkv`),
      episodeRow(SERIES, 1, 5, `${TV_ROOT}/Alpha/Season 01/Alpha.S01E05-06.mkv`),
      episodeRow(SERIES, 1, 7, `${TV_ROOT}/Alpha/Season 01/Alpha.S01E07-1080p.mkv`),
      episodeRow(SERIES, 1, 20, `${TV_ROOT}/Alpha/Season 01/Alpha.S01E20-E40.mkv`),
    ])
    world.tmdbEpisodes.set(
      1399,
      [1, 2, 3, 4, 5, 6, 7, 8, 21].map((episode) => ep(1, episode, day(-5))),
    )
    await service.follow({ seriesId: SERIES })
    expect((await wantedEpisodes()).map((entry) => entry.episode)).toEqual([8, 21])
  })

  it('calendar lists what airs after today and within the days asked, soonest first', async () => {
    world.tmdbEpisodes.set(1399, [
      ep(1, 1, day(0)),
      ep(1, 2, day(3)),
      ep(1, 3, day(9)),
      ep(0, 1, day(2)),
    ])
    await service.follow({ tmdbId: 1399, fromSeason: 1 })
    const entries = await calendarEpisodes({ days: 7 })
    expect(entries.map((entry) => entry.airDate)).toEqual([day(3)])
    expect((await calendarEpisodes({ days: 10 })).map((entry) => entry.episode)).toEqual([2, 3])
  })

  it("calendar adds today's when asked, and says what the library holds already", async () => {
    await library([
      seriesRow(SERIES, 'Alpha', 1399, 2011),
      episodeRow(SERIES, 1, 1, '/library/tv/Alpha/S01E01.mkv'),
    ])
    world.tmdbEpisodes.set(1399, [
      ep(1, 0, day(-1)),
      ep(1, 1, day(0)),
      ep(1, 2, day(0)),
      ep(1, 3, day(2)),
    ])
    await service.follow({ seriesId: SERIES })
    const asked = await service.calendar({ days: 7, includeToday: true })
    expect(asked.map((entry) => [entry.kind === 'series' && entry.episode, entry.hasFile])).toEqual(
      [
        [1, true],
        [2, false],
        [3, false],
      ],
    )
    expect(await service.calendar({ days: 7 })).toHaveLength(1)
  })

  describe('what is known of a series beyond its episodes', () => {
    it('a series with no episode yet was checked: it waits, it is not unread', async () => {
      await service.follow({ tmdbId: 1399 })
      const [waiting] = await followedSeries()
      expect(waiting).toMatchObject({
        airedCount: 0,
        seasonCount: 0,
        missingCount: 0,
        nextAirDate: null,
        catalogRefreshedAt: NOW,
      })
      world.tmdbEpisodes.set(1400, new Error('upstream 503'))
      await service.follow({ tmdbId: 1400 })
      const unread = (await followedSeries()).find((entry) => entry.tmdbId === 1400)
      expect(unread?.catalogRefreshedAt).toBeNull()
    })

    it('following again keeps when it was checked, and a new key starts unread', async () => {
      await service.follow({ tmdbId: 1399 })
      world.tmdbEpisodes.set(1399, new Error('upstream 503'))
      expect((await service.follow({ tmdbId: 1399, fromSeason: 2 })).catalogRefreshedAt).toBe(NOW)
      await library([seriesRow(SERIES, 'Alpha', 1399, 2011)])
      expect((await service.follow({ seriesId: SERIES })).catalogRefreshedAt).toBeNull()
    })

    it('counts the seasons and the aired episodes of the wanted ones', async () => {
      world.tmdbEpisodes.set(1399, [
        ep(0, 1, day(-90)),
        ep(1, 1, day(-60)),
        ep(2, 1, day(-2)),
        ep(2, 2, day(0)),
        ep(3, 1, day(30)),
      ])
      expect(await service.follow({ tmdbId: 1399, fromSeason: 2 })).toMatchObject({
        seasonCount: 3,
        airedCount: 2,
        missingCount: 2,
      })
    })

    it('says whether it ended and its poster, and a status that is not read keeps the held one', async () => {
      world.outlook = { ended: true, poster: 'https://img/p.jpg' }
      expect(await service.follow({ tmdbId: 1399 })).toMatchObject({
        ended: true,
        onlinePosterUrl: 'https://img/p.jpg',
        posterPath: null,
      })
      world.outlook = new Error('upstream 503')
      expect(await service.refresh('tmdb:1399')).toBe(true)
      expect((await followedSeries())[0]).toMatchObject({
        ended: true,
        onlinePosterUrl: 'https://img/p.jpg',
      })
    })
  })

  it('unfollow drops the follow and its catalog, and is idempotent', async () => {
    world.tmdbEpisodes.set(1399, [ep(1, 1, day(-1))])
    await service.follow({ tmdbId: 1399 })
    expect(await service.unfollow('tmdb:1399')).toEqual({ removed: true })
    expect(await real.db.count(FOLLOWED)).toBe(0)
    expect(await real.db.count(FOLLOWED_EPISODES)).toBe(0)
    expect(await service.unfollow('tmdb:1399')).toEqual({ removed: false })
  })

  describe('the catalog refresh', () => {
    it('keeps the previous catalog when a fetch fails or answers nothing, and says so with the series id', async () => {
      world.tmdbEpisodes.set(1399, [ep(1, 1, day(-9)), ep(1, 2, day(-8))])
      await service.follow({ tmdbId: 1399 })
      world.tmdbEpisodes.set(1399, new Error('upstream 503'))
      await service.refresh('tmdb:1399')
      expect(await real.db.count(FOLLOWED_EPISODES)).toBe(2)
      const failed = logger.lines.find((line) => line.message.includes('catalog refresh failed'))
      expect(failed?.level).toBe('warn')
      expect(failed?.tags).toEqual({ seriesId: 'tmdb:1399' })
      world.tmdbEpisodes.set(1399, [])
      await service.refresh('tmdb:1399')
      expect(await real.db.count(FOLLOWED_EPISODES)).toBe(2)
      expect(logger.lines.some((line) => line.message.includes('empty catalog'))).toBe(true)
    })

    it('replaces the catalog on success: a dated episode, a moved date and a dropped one', async () => {
      world.tmdbEpisodes.set(1399, [ep(1, 1, undefined), ep(1, 2, day(4)), ep(1, 3, day(5))])
      await service.follow({ tmdbId: 1399 })
      world.clock = NOW + 60_000
      world.tmdbEpisodes.set(1399, [ep(1, 1, day(-1)), ep(1, 2, day(6))])
      await service.refresh('tmdb:1399')
      const rows = await real.db.query(FOLLOWED_EPISODES, {
        orderBy: { field: 'episode', direction: 'asc' },
      })
      expect(rows.map((row) => [row['episode'], row['airDate'], row['refreshedAt']])).toEqual([
        [1, day(-1), NOW + 60_000],
        [2, day(6), NOW + 60_000],
      ])
    })

    it('runs daily through the backlog lane: only the stale, only while the gate is open', async () => {
      world.tmdbEpisodes.set(1, [ep(1, 1, day(-2))])
      world.tmdbEpisodes.set(2, [ep(1, 1, day(-2))])
      await service.follow({ tmdbId: 1 })
      await service.follow({ tmdbId: 2 })
      world.episodeCalls = 0
      // Fresh catalogs: nothing is queued.
      await service.sweep()
      await service.settled()
      expect(world.episodeCalls).toBe(0)
      // A day later, with the gate closed (night window / pause / playing): parked, not run.
      world.clock = NOW + FOLLOW_REFRESH_MS + 1
      world.verdict = { open: false, reason: 'playing' }
      await service.sweep()
      await service.settled()
      expect(world.episodeCalls).toBe(0)
      // The gate opens: the parked backlog runs at its next look.
      world.verdict = { open: true }
      await vi.advanceTimersByTimeAsync(BACKLOG_RECHECK_MS + 1)
      await service.settled()
      expect(world.episodeCalls).toBe(2)
    })
  })

  it('a series with no episode yet is read again once a day, like any other, not at every sweep', async () => {
    await service.follow({ tmdbId: 1399 })
    world.episodeCalls = 0
    const sweepAt = async (clock: number): Promise<number> => {
      world.clock = clock
      await service.sweep()
      await service.settled()
      return world.episodeCalls
    }
    expect(await sweepAt(NOW + FOLLOW_REFRESH_MS - 1)).toBe(0)
    expect(await sweepAt(NOW + FOLLOW_REFRESH_MS)).toBe(1)
    expect(await sweepAt(NOW + FOLLOW_REFRESH_MS + 3_600_000)).toBe(1)
  })

  it('a series with one hidden copy is hidden from every read, whichever copy the follow is linked to', async () => {
    const copy = 'arr:s:bbb'
    world.tmdbEpisodes.set(1399, [ep(1, 1, day(-2)), ep(1, 2, day(2))])
    await library([seriesRow(SERIES, 'Alpha', 1399, 2011), seriesRow(copy, 'Alpha', 1399, 2011)])
    await service.follow({ seriesId: SERIES })
    const reads = async (sees?: SeesTitle) => [
      (await service.listFollowed(sees)).length,
      (await service.wanted({}, sees)).length,
      (await service.calendar({ days: 5 }, sees)).length,
    ]
    for (const hidden of [SERIES, copy]) {
      const sees: SeesTitle = (copies) => copies.every((row) => row.id !== hidden)
      expect(await reads(sees)).toEqual([0, 0, 0])
      const refused = await service.followEpisodes(SERIES, sees).catch(String)
      const unknown = await service.followEpisodes('nobody', sees).catch(String)
      expect(refused).toBe(String(unknown).replace('nobody', SERIES))
    }
    expect(await reads(() => true)).toEqual([1, 1, 1])
    expect(await reads()).toEqual([1, 1, 1])
    expect(await service.followEpisodes(SERIES)).toHaveLength(2)
  })

  it('a series whose library item got another number stays hidden by that item', async () => {
    await library([seriesRow(SERIES, 'Alpha', 1399, 2011)])
    await service.follow({ seriesId: SERIES })
    await library([seriesRow(SERIES, 'Alpha', 1400, 2011)])
    expect(
      await service.listFollowed((copies) => copies.every((row) => row.id !== SERIES)),
    ).toEqual([])
  })

  describe('destination', () => {
    it('is the season folder the library already sees, named as it is on disk', async () => {
      await library([
        seriesRow(SERIES, 'Alpha', 1399, 2011),
        episodeRow(SERIES, 2, 1, `${TV_ROOT}/Alpha (2011)/Stagione 2/e1.mkv`),
        episodeRow(SERIES, 2, 2, `${TV_ROOT}/Alpha (2011)/Stagione 2/e2.mkv`),
      ])
      await service.follow({ seriesId: SERIES })
      expect(await service.destination(SERIES, 2)).toEqual({
        path: `${TV_ROOT}/Alpha (2011)/Stagione 2`,
        seriesFolder: `${TV_ROOT}/Alpha (2011)`,
        existing: true,
      })
    })

    it('is a sibling season folder in the existing series folder, in the naming it uses', async () => {
      await library([
        seriesRow(SERIES, 'Alpha', 1399, 2011),
        episodeRow(SERIES, 1, 1, `${TV_ROOT}/Alpha (2011)/S01/e1.mkv`),
      ])
      await service.follow({ seriesId: SERIES })
      expect(await service.destination(SERIES, 3)).toEqual({
        path: `${TV_ROOT}/Alpha (2011)/S03`,
        seriesFolder: `${TV_ROOT}/Alpha (2011)`,
        existing: false,
      })
    })

    it('is Season NN in a series folder whose files sit loose, and Title (Year)/Season NN under the first root when nothing is on disk', async () => {
      await library([
        seriesRow(SERIES, 'Alpha', 1399, 2011),
        episodeRow(SERIES, 1, 1, `${TV_ROOT}/Alpha (2011)/e1.mkv`),
      ])
      await service.follow({ seriesId: SERIES })
      expect((await service.destination(SERIES, 4)).path).toBe(`${TV_ROOT}/Alpha (2011)/Season 04`)
      world.tmdbEpisodes.set(500, [])
      await service.follow({ tmdbId: 500 })
      world.seriesRoots = ['/library/first', '/library/second']
      expect(await service.destination('tmdb:500', 1)).toEqual({
        path: '/library/first/Remote 500 (2021)/Season 01',
        seriesFolder: '/library/first/Remote 500 (2021)',
        existing: false,
      })
    })

    it('makes a safe folder name: no control characters or leading dots, reserved names suffixed', async () => {
      const names: [string, string][] = [
        ['..Hidden\u0007 Show', 'Hidden Show'],
        ['CON', 'CON_'],
        ['lpt3', 'lpt3_'],
        ['Console', 'Console'],
      ]
      for (const [index, [title, folder]] of names.entries()) {
        const id = `folder:s:n${index}`
        await library([seriesRow(id, title, 100 + index, null)])
        await service.follow({ seriesId: id })
        expect((await service.destination(id, 1)).seriesFolder).toBe(`${TV_ROOT}/${folder}`)
      }
    })

    it('strips what a folder name cannot hold, drops an unknown year, and refuses without a root', async () => {
      await library([seriesRow(SERIES, 'Who/What: Next?', 9, null)])
      await service.follow({ seriesId: SERIES })
      expect((await service.destination(SERIES, 12)).path).toBe(`${TV_ROOT}/WhoWhat Next/Season 12`)
      world.seriesRoots = []
      await expect(service.destination(SERIES, 1)).rejects.toThrow(/no-series-root/)
      await expect(service.destination('tmdb:1', 1)).rejects.toThrow(/unknown-follow/)
    })
  })

  describe('rescanPath', () => {
    it('starts the library scan for a path inside a library folder, and refuses one outside', async () => {
      expect(await service.rescanPath(`${TV_ROOT}/Alpha/Season 01`)).toEqual({
        started: true,
        scope: 'library',
      })
      expect(world.rescans).toBe(1)
      await expect(service.rescanPath('/etc')).rejects.toThrow(/path-outside-library/)
      await expect(service.rescanPath(`${TV_ROOT}/../etc`)).rejects.toThrow(/path-outside-library/)
      expect(world.rescans).toBe(1)
    })

    it('judges real paths: a symlink inside a root that points outside is refused', async () => {
      const base = mkdtempSync(join(tmpdir(), 'dominevo-follow-'))
      try {
        const root = join(base, 'tv')
        const outside = join(base, 'elsewhere')
        mkdirSync(join(root, 'Alpha'), { recursive: true })
        mkdirSync(outside)
        symlinkSync(outside, join(root, 'escape'))
        world.libraryRoots = [root]
        expect((await service.rescanPath(join(root, 'Alpha'))).started).toBe(true)
        // A folder not made yet is judged by its resolved path.
        expect((await service.rescanPath(join(root, 'New Show'))).started).toBe(true)
        await expect(service.rescanPath(join(root, 'escape'))).rejects.toThrow(
          /path-outside-library/,
        )
        await expect(service.rescanPath(join(root, 'escape', 'deeper'))).rejects.toThrow(
          /path-outside-library/,
        )
        expect(world.rescans).toBe(2)
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    })
  })
})
