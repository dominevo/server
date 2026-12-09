import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LibraryDb } from '../db.js'
import type { ArrFetch } from '../arr-client.js'
import { LibraryStore, RECENT_EPISODE_BATCH_MS } from '../library-store.js'
import { ITEMS } from '../rows.js'
import { ARR_SOURCES, arrAnswers, scanRig } from './fixtures.js'
import { scanLibrary } from '../scanner.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const DAY = 24 * 60 * 60 * 1000
const NOW = 1_800_000_000_000

function itemRow(
  id: string,
  over: Record<string, unknown>,
  recentAt?: number,
): Record<string, unknown> {
  const title = String(over['title'] ?? id)
  return {
    id,
    kind: 'movie',
    parentId: null,
    title,
    sortTitle: title.toLowerCase(),
    titleFold: title.toLowerCase(),
    year: 2000,
    seasonNumber: null,
    episodeNumber: null,
    overview: null,
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    posterSource: null,
    fanartSource: null,
    sourceId: 'folder',
    filePath: `/library/${id.replace(/:/g, '_')}.mkv`,
    topLevel: true,
    addedAt: 1,
    seenAt: 1,
    recentAt: recentAt ?? null,
    ...over,
  }
}

function episode(
  id: string,
  parentId: string,
  s: number,
  e: number,
  addedAt: number,
  over: Record<string, unknown> = {},
) {
  return itemRow(id, {
    kind: 'episode',
    parentId,
    topLevel: false,
    seasonNumber: s,
    episodeNumber: e,
    addedAt,
    ...over,
  })
}

describe('recently added: movies and series with new episodes', () => {
  let real: RealDb
  let store: LibraryStore

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, recordingLogger())
    await store.init()
  })
  afterEach(() => real.close())

  it('a series with an old addedAt and an episode added now comes first as newEpisodes, opening on the batch start', async () => {
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        itemRow('m:new', { title: 'Fresh movie', addedAt: NOW - DAY }, NOW - DAY),
        itemRow('s:old', { kind: 'series', title: 'Old show', addedAt: 100 }, NOW),
        episode('s:old:e1', 's:old', 1, 1, 100),
        episode('s:old:e2', 's:old', 3, 4, NOW - 1000),
        episode('s:old:e3', 's:old', 3, 2, NOW),
        episode('s:old:e4', 's:old', 3, 3, NOW - 2 * DAY),
      ],
    )
    const rows = await store.listRecentlyAdded('ann')
    expect(rows.map((r) => [r.id, r.reason])).toEqual([
      ['s:old', 'newEpisodes'],
      ['m:new', 'new'],
    ])
    const [series, movie] = rows
    expect(series?.newEpisodeCount).toBe(2)
    // e4 is 2 days before the newest: not in the batch; e1 neither.
    expect(series?.targetEpisode).toEqual({ itemId: 's:old:e3', seasonNumber: 3, episodeNumber: 2 })
    expect(movie?.newEpisodeCount).toBeNull()
    expect(movie?.targetEpisode).toBeNull()
    expect(RECENT_EPISODE_BATCH_MS).toBe(DAY)
  })

  it('lists only what can be played: no arr movie without a file, no series without a playable episode', async () => {
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        itemRow('arr:movie:nofile', { sourceId: 'arr-movies', filePath: null }, NOW),
        itemRow('m:filed', {}, NOW - DAY),
        itemRow('s:empty', { kind: 'series', sourceId: 'arr-series', filePath: null }, NOW),
        episode('s:empty:e1', 's:empty', 1, 1, NOW, { filePath: null }),
        itemRow('s:one', { kind: 'series', filePath: null }, NOW - 2 * DAY),
        episode('s:one:e1', 's:one', 1, 1, NOW - 2 * DAY, { filePath: null }),
        episode('s:one:e2', 's:one', 1, 2, NOW - 2 * DAY),
      ],
    )
    const out = await store.listRecentlyAdded('ann')
    expect(out.map((r) => r.id)).toEqual(['m:filed', 's:one'])
  })

  it('fills the row past unplayable rows that rank first', async () => {
    const dead = Array.from({ length: 5 }, (_, i) =>
      itemRow(`d:${i}`, { sourceId: 'arr-movies', filePath: null, addedAt: 5000 + i }, 5000 + i),
    )
    const live = Array.from({ length: 3 }, (_, i) =>
      itemRow(`l:${i}`, { addedAt: 100 + i }, 100 + i),
    )
    await real.db.upsertMany(ITEMS, ['id'], [...dead, ...live])
    expect((await store.listRecentlyAdded('ann', 3)).map((r) => r.id)).toEqual([
      'l:2',
      'l:1',
      'l:0',
    ])
  })

  it('a brand-new series (own addedAt is recentAt) is new', async () => {
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        itemRow('s:fresh', { kind: 'series', addedAt: NOW }, NOW),
        episode('s:fresh:e1', 's:fresh', 1, 1, NOW),
      ],
    )
    const [entry] = await store.listRecentlyAdded('ann')
    expect(entry?.reason).toBe('new')
  })

  it('serves limit 20 with blocked items among the newest', async () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      itemRow(`m:${String(i).padStart(2, '0')}`, { addedAt: 1000 + i }, 1000 + i),
    )
    await real.db.upsertMany(ITEMS, ['id'], rows)
    await real.db.upsertMany(
      'media-library:blocks',
      ['userId', 'itemId'],
      [
        { userId: 'ann', itemId: 'm:29', blockedAt: 1 },
        { userId: 'ann', itemId: 'm:28', blockedAt: 1 },
      ],
    )
    const out = await store.listRecentlyAdded('ann')
    expect(out).toHaveLength(20)
    expect(out[0]?.id).toBe('m:27')
    expect(out.some((r) => r.id === 'm:29')).toBe(false)
  })

  it('the migration backfill keeps the old order for rows that have no recentAt', async () => {
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        itemRow('m:a', { addedAt: 500 }),
        itemRow('s:b', { kind: 'series', addedAt: 100 }),
        episode('s:b:e1', 's:b', 1, 1, 700),
        itemRow('m:c', { addedAt: 600 }),
        itemRow('m:kept', { addedAt: 10 }, 9999),
      ],
    )
    await new LibraryStore(real.db, recordingLogger()).init()
    const stored = new Map(
      (await store.queryItems({ where: { topLevel: true } })).map((r) => [r.id, r.recentAt]),
    )
    expect(stored.get('m:a')).toBe(500)
    expect(stored.get('s:b')).toBe(700)
    expect(stored.get('m:c')).toBe(600)
    expect(stored.get('m:kept')).toBe(9999)
    expect((await store.listRecentlyAdded('ann')).map((r) => r.id)).toEqual([
      'm:kept',
      's:b',
      'm:c',
      'm:a',
    ])
  })
})

describe('the scan maintains recentAt', () => {
  let real: RealDb
  const logger = recordingLogger()
  beforeEach(async () => {
    real = await openRealDb()
  })
  afterEach(() => real.close())

  it('keeps the arr age on adoption, then a new episode of a known series moves it to the scan', async () => {
    const store = new LibraryStore(real.db, logger)
    await store.init()
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    const before = await store.listRecentlyAdded('ann')
    const alpha = before.find((r) => r.title === 'The Alpha Show')
    expect(alpha?.reason).toBe('new')
    expect(alpha?.addedAt).toBe(Date.parse('2024-01-01T00:00:00Z'))
    expect(before[0]?.title).toBe('Gamma')

    const more: ArrFetch = async (url, apiKey) => {
      const base = await arrAnswers()(url, apiKey)
      if (url.includes('/api/v3/episode?seriesId=1') && Array.isArray(base))
        return [
          ...base,
          {
            id: 102,
            title: 'Two',
            seasonNumber: 1,
            episodeNumber: 2,
            episodeFile: null,
            images: [],
          },
        ]
      return base
    }
    await scanLibrary({ ...scanRig(real.db, logger, more).deps, now: () => NOW }, ARR_SOURCES)
    const after = await store.listRecentlyAdded('ann')
    expect(after[0]?.title).toBe('The Alpha Show')
    expect(after[0]?.reason).toBe('newEpisodes')
    expect(after[0]?.newEpisodeCount).toBe(1)
    expect(after[0]?.targetEpisode?.episodeNumber).toBe(2)
  })

  it('a rescan with an empty episode list keeps recentAt and the newEpisodes reason; an unchanged rescan leaves it as it was', async () => {
    const store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    const more: ArrFetch = async (url, apiKey) => {
      const base = await arrAnswers()(url, apiKey)
      if (url.includes('/api/v3/episode?seriesId=1') && Array.isArray(base))
        return [
          ...base,
          {
            id: 102,
            title: 'Two',
            seasonNumber: 1,
            episodeNumber: 2,
            episodeFile: null,
            images: [],
          },
        ]
      return base
    }
    await scanLibrary({ ...scanRig(real.db, logger, more).deps, now: () => NOW }, ARR_SOURCES)
    const recentOf = async (): Promise<Map<string, number | null | undefined>> =>
      new Map(
        (await store.queryItems({ where: { topLevel: true } })).map((r) => [r.id, r.recentAt]),
      )
    const afterNew = await recentOf()
    expect([...afterNew.values()]).toContain(NOW)

    // Unchanged rescan, later clock: nothing moves.
    await scanLibrary({ ...scanRig(real.db, logger, more).deps, now: () => NOW + DAY }, ARR_SOURCES)
    expect(await recentOf()).toEqual(afterNew)

    expect((await store.listRecentlyAdded('ann'))[0]).toMatchObject({
      title: 'The Alpha Show',
      reason: 'newEpisodes',
    })

    // The episode list comes back empty: the series keeps its recentAt, and has nothing to play.
    const none: ArrFetch = async (url, apiKey) => {
      const base = await arrAnswers()(url, apiKey)
      return url.includes('/api/v3/episode?seriesId=1') ? [] : base
    }
    await scanLibrary(
      { ...scanRig(real.db, logger, none).deps, now: () => NOW + 2 * DAY },
      ARR_SOURCES,
    )
    expect(await recentOf()).toEqual(afterNew)
    expect((await store.listRecentlyAdded('ann')).map((r) => r.title)).not.toContain(
      'The Alpha Show',
    )
  })

  it('a backfilled database does no backfill work, and a large backfill is written in batches', async () => {
    await new LibraryStore(real.db, logger).init()
    const rows = Array.from({ length: 1200 }, (_, i) => itemRow(`m:${i}`, { addedAt: 10 + i }))
    await real.db.upsertMany(ITEMS, ['id'], rows)
    const upserts: number[] = []
    const counting: LibraryDb = {
      ...real.db,
      upsertMany: async (c, k, r) => {
        upserts.push(r.length)
        await real.db.upsertMany(c, k, r)
      },
    }
    await new LibraryStore(counting, logger).init()
    expect(upserts).toEqual([500, 500, 200])
    upserts.length = 0
    await new LibraryStore(counting, logger).init()
    expect(upserts).toEqual([])
  })
})
