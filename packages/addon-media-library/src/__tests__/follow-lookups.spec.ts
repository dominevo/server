/**
 * How the follow lists match titles to library items, over the real SQLite settings store: how many
 * statements that takes for N followed titles (planning#1551), how the store finds the rows, and that a
 * bulk read answers what one lookup per title did. A series' catalog and episodes are read apart.
 */
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FollowService, type SeesTitle } from '../follow-service.js'
import { COLLECTIONS, FOLLOWED, FOLLOWED_EPISODES, ITEMS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const NOW = new Date(2026, 5, 15, 12, 0).getTime()
const PlanRowSchema = z.object({ detail: z.string() })

const item = (fields: Record<string, unknown>): Record<string, unknown> => ({
  parentId: null,
  title: 'x',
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

const follow = (
  kind: 'movie' | 'series',
  tmdbId: number,
  id = kind === 'movie' ? `tmdb-movie:${tmdbId}` : `tmdb:${tmdbId}`,
): Record<string, unknown> => ({
  id,
  kind,
  tmdbId,
  title: `${kind} ${String(tmdbId).padStart(5, '0')}`,
  year: 2020,
  fromSeason: 1,
  createdAt: 1,
  releaseDate: kind === 'movie' ? '2026-06-01' : null,
  releaseCheckedAt: null,
  catalogCheckedAt: null,
  ended: null,
  posterUrl: null,
})

describe('what the follow lists ask of the library', () => {
  let real: RealDb
  let service: FollowService
  const everyone: SeesTitle = () => true

  beforeEach(async () => {
    real = await openRealDb()
    for (const declaration of COLLECTIONS) await real.db.declare(declaration)
    service = new FollowService({
      db: real.db,
      logger: recordingLogger(),
      now: () => NOW,
      tmdb: async () => null,
      seriesRoots: async () => [],
      movieRoots: async () => [],
      tmdbClient: async () => ({
        language: 'en-US',
        call: async () => ({
          results: Array.from({ length: 20 }, (_, i) => ({ id: i + 1, title: 'x', name: 'x' })),
        }),
        withLanguage: () => {
          throw new Error('not used here')
        },
      }),
      libraryRoots: async () => [],
      rescan: () => true,
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    service.dispose()
    real.close()
  })

  const items = (rows: readonly Record<string, unknown>[]): Promise<void> =>
    real.db.upsertMany(ITEMS, ['id'], rows)
  const follows = (rows: readonly Record<string, unknown>[]): Promise<void> =>
    real.db.upsertMany(FOLLOWED, ['id'], rows)

  /** The statements `read` prepares that look titles up: by id or by TMDB id, not a series' episodes. */
  async function lookupsOf(read: () => Promise<unknown>): Promise<string[]> {
    const spy = vi.spyOn(Database.prototype, 'prepare')
    try {
      await read()
      return spy.mock.calls
        .map((call) => String(call[0]))
        .filter(
          (sql) =>
            sql.startsWith('SELECT') &&
            sql.includes('"media-library:items"') &&
            !sql.includes('"parentId" ='),
        )
    } finally {
      spy.mockRestore()
    }
  }

  /** `count` followed movies and `count` followed series, all on disk; half the series under another id. */
  async function seed(count: number): Promise<void> {
    const ids = Array.from({ length: count }, (_, i) => i + 1)
    await items([
      ...ids.map((n) => item({ id: `m${n}`, kind: 'movie', tmdbId: n, filePath: `/m/${n}.mkv` })),
      ...ids.map((n) => item({ id: `s${n}`, kind: 'series', tmdbId: n })),
    ])
    await follows([
      ...ids.map((n) => follow('movie', n)),
      ...ids.map((n) => follow('series', n, n % 2 === 0 ? `s${n}` : undefined)),
    ])
  }

  const reads: readonly (readonly [string, (sees?: SeesTitle) => Promise<unknown>])[] = [
    ['listFollowed', (sees) => service.listFollowed(sees)],
    ['wanted', (sees) => service.wanted({}, sees)],
    ['calendar', (sees) => service.calendar({ days: 7 }, sees)],
  ]
  for (const [name, read] of reads)
    for (const [who, sees] of [
      ['nobody in particular', undefined],
      ['a person', everyone],
    ] as const)
      it(`${name} for ${who} prepares as many lookups for 60 titles as for 6`, async () => {
        await seed(3)
        const few = (await lookupsOf(() => read(sees))).length
        await seed(30)
        const many = (await lookupsOf(() => read(sees))).length
        expect(few).toBeGreaterThan(0)
        expect(many).toBe(few)
        expect(many).toBeLessThanOrEqual(2)
      })

  it('a title search for a person looks its hits up in one statement', async () => {
    await seed(20)
    expect(await lookupsOf(() => service.lookupMovies({ term: 'x' }, everyone))).toHaveLength(1)
    expect(await lookupsOf(() => service.searchSeries({ term: 'x' }, everyone))).toHaveLength(1)
  })

  it('more titles than one statement takes are all answered', async () => {
    await seed(620)
    const listed = await service.listFollowed(everyone)
    expect(listed).toHaveLength(1240)
    expect(listed.every((entry) => entry.libraryItemId !== null)).toBe(true)
    expect((await lookupsOf(() => service.listFollowed(everyone))).length).toBeLessThanOrEqual(6)
  })

  it('episodes that carry the TMDB id of their show are not read to match it', async () => {
    await seed(10)
    const episodes = Array.from({ length: 1500 }, (_, i) =>
      item({
        id: `e${i}`,
        kind: 'episode',
        parentId: `s${(i % 10) + 1}`,
        topLevel: false,
        tmdbId: (i % 10) + 1,
        seasonNumber: 1,
        episodeNumber: Math.floor(i / 10) + 1,
        filePath: `/tv/${i}.mkv`,
      }),
    )
    const before = await service.listFollowed(everyone)
    await items(episodes)
    // Read with the shows, 1 500 episodes would take a second page.
    expect(await lookupsOf(() => service.listFollowed(everyone))).toHaveLength(2)
    expect(await service.listFollowed(everyone)).toEqual(before)
  })

  it('a lookup by TMDB id is served by its index, for one title and for a list', async () => {
    // Enough rows that a scan of the table is the wrong plan, and most of them nobody follows.
    await items(
      Array.from({ length: 3000 }, (_, i) =>
        item({
          id: `x${i}`,
          kind: 'episode',
          topLevel: false,
          parentId: 'p',
          tmdbId: i % 2 === 0 ? null : (i % 30) + 1,
        }),
      ),
    )
    await seed(30)
    const list = await lookupsOf(() => service.listFollowed())
    const one = await lookupsOf(() => service.followEpisodes('tmdb:1'))
    const byTmdb = [...list, ...one].filter((sql) => /WHERE[^]*"tmdbId"/.test(sql))
    expect(byTmdb.length).toBeGreaterThanOrEqual(2)
    const probe = new Database(join(real.dir, 'dominevo.db'), { readonly: true })
    try {
      for (const sql of byTmdb) {
        const plan = probe
          .prepare(`EXPLAIN QUERY PLAN ${sql}`)
          .all(...Array<number>(sql.match(/\?/g)?.length ?? 0).fill(1))
          .map((row) => PlanRowSchema.parse(row).detail)
          .join(' | ')
        expect(plan).toContain(
          sql.includes('"tmdbId" IN')
            ? 'idx_media_items_tmdb (tmdbId=? AND topLevel=?)'
            : 'idx_media_items_tmdb (tmdbId=?)',
        )
        expect(plan).not.toContain('SCAN')
      }
    } finally {
      probe.close()
    }
  })

  describe('one bulk read answers what one lookup per title did', () => {
    it('two copies of a movie: the one with a file is linked, the first by id when both have one', async () => {
      await items([
        item({ id: 'a-no-file', kind: 'movie', tmdbId: 1 }),
        item({ id: 'b-file', kind: 'movie', tmdbId: 1, filePath: '/m/1-hd.mkv' }),
        item({ id: 'd-file', kind: 'movie', tmdbId: 2, filePath: '/m/2-uhd.mkv' }),
        item({ id: 'c-file', kind: 'movie', tmdbId: 2, filePath: '/m/2-hd.mkv' }),
        item({ id: 'e-no-file', kind: 'movie', tmdbId: 3 }),
      ])
      await follows([follow('movie', 1), follow('movie', 2), follow('movie', 3)])
      expect(await service.listFollowed()).toMatchObject([
        { tmdbId: 1, libraryItemId: 'b-file', hasFile: true },
        { tmdbId: 2, libraryItemId: 'c-file', hasFile: true },
        { tmdbId: 3, libraryItemId: 'e-no-file', hasFile: false },
      ])
      expect((await service.wanted({})).map((entry) => entry.tmdbId)).toEqual([3])
    })

    it('a film and a series of the same number are two titles', async () => {
      await items([
        item({ id: 'film', kind: 'movie', tmdbId: 7, filePath: '/m/7.mkv' }),
        item({ id: 'show', kind: 'series', tmdbId: 8 }),
      ])
      await follows([
        follow('movie', 7),
        follow('series', 7),
        follow('movie', 8),
        follow('series', 8),
      ])
      expect(await service.listFollowed()).toMatchObject([
        { kind: 'movie', tmdbId: 7, libraryItemId: 'film' },
        { kind: 'movie', tmdbId: 8, libraryItemId: null, hasFile: false },
        { kind: 'series', tmdbId: 7, libraryItemId: null },
        { kind: 'series', tmdbId: 8, libraryItemId: 'show' },
      ])
      const hidden: SeesTitle = (copies) => copies.every((row) => row.id !== 'film')
      expect(
        (await service.listFollowed(hidden)).map((entry) => [entry.kind, entry.tmdbId]),
      ).toEqual([
        ['movie', 8],
        ['series', 7],
        ['series', 8],
      ])
    })

    it('an item without a TMDB id, or not at the top level, is no copy of a title', async () => {
      await items([
        item({ id: 'unnumbered', kind: 'movie', filePath: '/m/u.mkv' }),
        item({ id: 'inner', kind: 'movie', tmdbId: 5, topLevel: false, filePath: '/m/i.mkv' }),
      ])
      await follows([follow('movie', 5)])
      expect(await service.listFollowed()).toMatchObject([
        { tmdbId: 5, libraryItemId: null, hasFile: false },
      ])
      expect((await service.wanted({})).map((entry) => entry.tmdbId)).toEqual([5])
    })

    it('a series is linked by its own id before its TMDB id, also when that item lost its number', async () => {
      await items([
        item({ id: 'a-twin', kind: 'series', tmdbId: 9 }),
        item({ id: 'own', kind: 'series', tmdbId: null }),
        item({
          id: 'own-e1',
          kind: 'episode',
          parentId: 'own',
          topLevel: false,
          seasonNumber: 1,
          episodeNumber: 1,
          filePath: '/tv/own/S01E01.mkv',
        }),
      ])
      await follows([follow('series', 9, 'own')])
      await real.db.upsertMany(
        FOLLOWED_EPISODES,
        ['followId', 'season', 'episode'],
        [1, 2].map((episode) => ({
          followId: 'own',
          season: 1,
          episode,
          title: null,
          airDate: '2026-06-01',
          refreshedAt: 1,
        })),
      )
      expect(await service.listFollowed()).toMatchObject([
        { libraryItemId: 'own', missingCount: 1 },
      ])
      expect(await service.wanted({})).toMatchObject([{ season: 1, episode: 2 }])
    })

    it('a title is shown by every copy of it and by the item it is followed by, held or not', async () => {
      await items([
        item({ id: 'own', kind: 'series', tmdbId: null }),
        item({ id: 'twin', kind: 'series', tmdbId: 9 }),
        item({ id: 'hd', kind: 'movie', tmdbId: 4 }),
        item({ id: 'uhd', kind: 'movie', tmdbId: 4 }),
      ])
      await follows([follow('series', 9, 'own'), follow('movie', 4), follow('movie', 6)])
      const asked: string[][] = []
      const sees: SeesTitle = (copies) => {
        asked.push(copies.map((row) => row.id))
        return !copies.some((row) => row.id === 'uhd')
      }
      expect((await service.listFollowed(sees)).map((entry) => entry.tmdbId)).toEqual([6, 9])
      expect(asked.toSorted()).toEqual([[], ['hd', 'uhd'], ['own', 'twin']])
    })
  })
})
