import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { ITEMS } from '../rows.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MOVIE = 'arr-movies:m:7'
const EPISODE = 'arr-series:e:101'

describe('LibraryStore progress and reads over the real SQLite store', () => {
  let real: RealDb
  let store: LibraryStore
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
  })
  afterEach(() => real.close())

  it('the write with the later updatedAt wins, whatever order they arrive in', async () => {
    await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 5_000,
      durationMs: 100_000,
      updatedAt: 200,
    })
    const stale = await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 1_000,
      durationMs: 100_000,
      updatedAt: 100,
    })
    expect(stale).toMatchObject({ positionMs: 5_000, updatedAt: 200 })
    expect(await store.getProgress('ann', MOVIE)).toMatchObject({
      positionMs: 5_000,
    })
    const newer = await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 9_000,
      durationMs: 100_000,
      updatedAt: 300,
    })
    expect(newer).toMatchObject({ positionMs: 9_000, updatedAt: 300 })
  })

  it('two writes racing for the same item still end on the later clock', async () => {
    await Promise.all([
      store.setProgress('ann', {
        itemId: MOVIE,
        positionMs: 2_000,
        durationMs: 100_000,
        updatedAt: 20,
      }),
      store.setProgress('ann', {
        itemId: MOVIE,
        positionMs: 1_000,
        durationMs: 100_000,
        updatedAt: 10,
      }),
    ])
    expect(await store.getProgress('ann', MOVIE)).toMatchObject({
      positionMs: 2_000,
      updatedAt: 20,
    })
  })

  it('a second user sees their own progress, never the first one’s', async () => {
    await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 50_000,
      durationMs: 100_000,
      updatedAt: 1,
    })
    expect(await store.getProgress('bob', MOVIE)).toBeNull()
    await store.setProgress('bob', {
      itemId: MOVIE,
      positionMs: 7_000,
      durationMs: 100_000,
      updatedAt: 2,
    })
    expect(await store.getProgress('ann', MOVIE)).toMatchObject({
      positionMs: 50_000,
    })
    expect(await store.getProgress('bob', MOVIE)).toMatchObject({
      positionMs: 7_000,
    })
    expect((await store.listContinue('bob')).map((entry) => entry.progress.positionMs)).toEqual([
      7_000,
    ])
    const movies = await store.listMovies('bob')
    expect(movies.items[0]?.progress?.positionMs).toBe(7_000)
  })

  it('is watched from 90 percent and not before', async () => {
    const below = await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 89_000,
      durationMs: 100_000,
      updatedAt: 1,
    })
    expect(below.watched).toBe(false)
    const at = await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 90_000,
      durationMs: 100_000,
      updatedAt: 2,
    })
    expect(at.watched).toBe(true)
    expect(await store.listContinue('ann')).toEqual([])
  })

  it('markWatched flips the flag and false rewinds; a watched series marks its episodes', async () => {
    await store.setProgress('ann', {
      itemId: EPISODE,
      positionMs: 10_000,
      durationMs: 3_600_000,
      updatedAt: 1,
    })
    const done = await store.markWatched('ann', {
      itemId: 'arr-series:s:1',
      updatedAt: 5,
    })
    expect(done.watched).toBe(true)
    expect(await store.getProgress('ann', EPISODE)).toMatchObject({
      watched: true,
      updatedAt: 5,
    })
    const undone = await store.markWatched('ann', {
      itemId: EPISODE,
      watched: false,
      updatedAt: 6,
    })
    expect(undone).toMatchObject({ watched: false, positionMs: 0 })
    expect(await store.listSeasons('ann', 'arr-series:s:1')).toEqual([
      { seasonNumber: 1, episodeCount: 1, watchedCount: 0, posterUrl: null },
    ])
  })

  it('refuses progress for an unknown item and for a series', async () => {
    await expect(
      store.setProgress('ann', {
        itemId: 'nope:m:1',
        positionMs: 1,
        durationMs: 2,
        updatedAt: 1,
      }),
    ).rejects.toThrow('unknown item')
    await expect(
      store.setProgress('ann', {
        itemId: 'arr-series:s:1',
        positionMs: 1,
        durationMs: 2,
        updatedAt: 1,
      }),
    ).rejects.toThrow('an episode or a video')
  })

  it('lists continue-watching latest first, with the item', async () => {
    await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 1_000,
      durationMs: 100_000,
      updatedAt: 10,
    })
    await store.setProgress('ann', {
      itemId: EPISODE,
      positionMs: 2_000,
      durationMs: 100_000,
      updatedAt: 20,
    })
    const entries = await store.listContinue('ann')
    expect(entries.map((entry) => entry.item.id)).toEqual([EPISODE, MOVIE])
  })

  it('listEpisodes returns the stored overview of each episode, null when it has none', async () => {
    const [pilot] = await store.queryItems({ where: { id: EPISODE } })
    if (pilot === undefined) throw new Error('fixture episode missing')
    await real.db.upsertMany(ITEMS, ['id'], [{ ...pilot, overview: 'The pilot plot.' }])
    expect((await store.listEpisodes('ann', 'arr-series:s:1', 1)).map((e) => e.overview)).toEqual([
      'The pilot plot.',
    ])
    expect((await store.listEpisodes('ann', 'arr-series:s:2', 1)).map((e) => e.overview)).toEqual([
      null,
    ])
  })

  it('browses: series sorted ignoring the article, search folds case and accents, detail carries the play path', async () => {
    expect((await store.listSeries('ann')).items.map((item) => item.title)).toEqual([
      'The Alpha Show',
      'Béta',
    ])
    expect((await store.search('ann', 'BETA')).map((item) => item.title)).toEqual(['Béta'])
    const detail = await store.getItem('ann', MOVIE)
    expect(detail).toMatchObject({
      playable: true,
      playPath: '/addon/media-library/file/arr-movies:m:7',
      ids: { tmdb: 77, imdb: 'tt77' },
    })
    expect((await store.getItem('ann', 'arr-series:e:201'))?.playPath).toBeNull()
    expect(await store.getItem('ann', 'nope:m:9')).toBeNull()
    expect((await store.listRecentlyAdded('ann', 2)).map((item) => item.id)).toEqual([
      MOVIE,
      'arr-series:s:1',
    ])
    // a playable item without a cover still has a poster: a frame cut from its file
    expect((await store.getItem('ann', MOVIE))?.posterPath).toBe(
      '/addon/media-library/img/arr-movies:m:7/poster',
    )
    expect(await store.imageSource('ann', MOVIE, 'poster')).toMatchObject([{ kind: 'frame' }])
    expect(await store.imageSource('ann', MOVIE, 'fanart')).toEqual([])
    expect(await store.imageSource('ann', 'arr-series:e:201', 'poster')).toEqual([
      { kind: 'remote', url: 'https://artworks.example.com/e/201.jpg' },
    ])
    const [uno] = await store.queryItems({ where: { id: 'arr-series:e:201' } })
    if (uno === undefined) throw new Error('fixture episode missing')
    await real.db.upsertMany(ITEMS, ['id'], [{ ...uno, posterSource: 'http://x.test/a.jpg' }])
    logger.lines.length = 0
    // an absolute http cover is handed to the arr door, which fetches it only on the arr's own origin
    expect(await store.imageSource('ann', 'arr-series:e:201', 'poster')).toEqual([
      { kind: 'arr', path: 'http://x.test/a.jpg', sourceId: 'arr-series' },
    ])
    await real.db.upsertMany(ITEMS, ['id'], [{ ...uno, posterSource: 'ftp://x.test/a.jpg' }])
    expect(await store.imageSource('ann', 'arr-series:e:201', 'poster')).toEqual([])
    expect(
      logger.lines.find((line) => line.message === 'image skipped: no usable source')?.tags,
    ).toEqual({ itemId: 'arr-series:e:201' })
    expect(await store.imageSource('ann', 'arr-series:e:101', 'poster')).toMatchObject([
      { kind: 'arr', path: '/MediaCover/1/101-720.jpg' },
      { kind: 'frame' },
    ])
    expect((await store.getItem('ann', 'arr-series:s:1'))?.posterPath).toBe(
      '/addon/media-library/img/arr-series:s:1/poster',
    )
  })
})
