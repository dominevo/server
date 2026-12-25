import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryBrowser } from '../library-browser.js'
import { LibraryStore, WatchlistKindError } from '../library-store.js'
import { WATCHLIST } from '../rows.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, arrAnswers, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MOVIE = 'arr-movies:m:7'
const SERIES = 'arr-series:s:1'
const SERIES_TWO = 'arr-series:s:2'
const EPISODE = 'arr-series:e:101'

describe('the watchlist over the real SQLite store', () => {
  let real: RealDb
  let store: LibraryStore
  let browser: LibraryBrowser
  let clock = 1_000
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    clock = 1_000
    store = new LibraryStore(
      real.db,
      logger,
      () => 'en',
      () => (clock += 10),
    )
    await store.init()
    browser = new LibraryBrowser(store)
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
  })
  afterEach(() => real.close())

  it('is per user: what ann follows is not on bob’s list, and bob’s toggle leaves ann’s alone', async () => {
    await store.setWatchlisted('ann', SERIES, true)
    await store.setWatchlisted('ann', MOVIE, true)
    await store.setWatchlisted('bob', SERIES_TWO, true)
    expect(
      (await browser.listWatchlist('ann', {})).items.map((item) => item.id).toSorted(),
    ).toEqual([MOVIE, SERIES])
    expect((await browser.listWatchlist('bob', {})).items.map((item) => item.id)).toEqual([
      SERIES_TWO,
    ])
    await store.setWatchlisted('bob', SERIES, true)
    await store.setWatchlisted('bob', SERIES, false)
    expect((await browser.listWatchlist('ann', {})).total).toBe(2)
    expect((await browser.listWatchlist('nobody', {})).items).toEqual([])
  })

  it('lists the latest added first and pages with a total', async () => {
    await store.setWatchlisted('ann', SERIES, true)
    await store.setWatchlisted('ann', MOVIE, true)
    await store.setWatchlisted('ann', SERIES_TWO, true)
    const page = await browser.listWatchlist('ann', { limit: 2, offset: 0 })
    expect(page.items.map((item) => item.id)).toEqual([SERIES_TWO, MOVIE])
    expect(page.total).toBe(3)
    expect(
      (await browser.listWatchlist('ann', { limit: 2, offset: 2 })).items.map((item) => item.id),
    ).toEqual([SERIES])
  })

  it('is idempotent: adding twice keeps the first time, removing twice is still off', async () => {
    expect(await store.setWatchlisted('ann', SERIES, true)).toEqual({ on: true })
    await store.setWatchlisted('ann', MOVIE, true)
    expect(await store.setWatchlisted('ann', SERIES, true)).toEqual({ on: true })
    expect((await browser.listWatchlist('ann', {})).items.map((item) => item.id)).toEqual([
      MOVIE,
      SERIES,
    ])
    expect(await store.setWatchlisted('ann', SERIES, false)).toEqual({ on: false })
    expect(await store.setWatchlisted('ann', SERIES, false)).toEqual({ on: false })
    expect(await real.db.count(WATCHLIST, { where: { userId: 'ann' } })).toBe(1)
  })

  it('refuses an episode and an unknown item, and writes nothing', async () => {
    await expect(store.setWatchlisted('ann', EPISODE, true)).rejects.toBeInstanceOf(
      WatchlistKindError,
    )
    await expect(store.setWatchlisted('ann', EPISODE, true)).rejects.toThrow(/watchlist-kind/)
    await expect(store.setWatchlisted('ann', 'arr-movies:m:999', true)).rejects.toThrow(
      /unknown item/,
    )
    expect(await real.db.count(WATCHLIST)).toBe(0)
  })

  it('marks series and movies with the caller’s state on get, list and search, and never an episode', async () => {
    await store.setWatchlisted('ann', SERIES, true)
    expect((await store.getItem('ann', SERIES))?.watchlisted).toBe(true)
    expect((await store.getItem('bob', SERIES))?.watchlisted).toBe(false)
    expect((await store.getItem('ann', MOVIE))?.watchlisted).toBe(false)
    const series = (await store.listSeries('ann')).items
    expect(series.find((item) => item.id === SERIES)?.watchlisted).toBe(true)
    expect(series.find((item) => item.id === SERIES_TWO)?.watchlisted).toBe(false)
    expect((await store.listMovies('ann')).items[0]?.watchlisted).toBe(false)
    const found = await store.search('ann', 'alpha')
    expect(found.find((item) => item.id === SERIES)?.watchlisted).toBe(true)
    const episode = await store.getItem('ann', EPISODE)
    expect(episode).not.toBeNull()
    expect(episode).not.toHaveProperty('watchlisted')
    for (const entry of await store.listEpisodes('ann', SERIES, 1)) {
      expect(entry).not.toHaveProperty('watchlisted')
    }
  })

  it('drops the rows of an item that leaves the library, for every user, and keeps the others', async () => {
    await store.setWatchlisted('ann', MOVIE, true)
    await store.setWatchlisted('bob', MOVIE, true)
    await store.setWatchlisted('ann', SERIES, true)
    const rig = scanRig(
      real.db,
      logger,
      arrAnswers({
        movies: [{ id: 8, title: 'Delta', images: [], movieFile: null }],
      }),
    )
    await scanLibrary(rig.deps, ARR_SOURCES)
    expect((await browser.listWatchlist('ann', {})).items.map((item) => item.id)).toEqual([SERIES])
    expect(await real.db.count(WATCHLIST, { where: { itemId: MOVIE } })).toBe(0)
    expect((await browser.listWatchlist('bob', {})).total).toBe(0)
  })

  it('counts only the rows that resolve to an item, so a page is never shorter than its total', async () => {
    await store.setWatchlisted('ann', SERIES, true)
    await real.db.upsertMany(
      WATCHLIST,
      ['userId', 'itemId'],
      [{ userId: 'ann', itemId: 'arr-movies:m:404', addedAt: 99_999_999 }],
    )
    const page = await browser.listWatchlist('ann', { limit: 10, offset: 0 })
    expect(page.items.map((item) => item.id)).toEqual([SERIES])
    expect(page.total).toBe(1)
  })

  it('leaves out what is hidden from the person, in the page and in the total', async () => {
    await store.setWatchlisted('ann', SERIES, true)
    await store.setWatchlisted('ann', MOVIE, true)
    await store.setWatchlisted('ann', SERIES_TWO, true)
    await store.setItemBlocks(MOVIE, ['ann'])
    const page = await browser.listWatchlist('ann', { limit: 2 })
    expect(page.items.map((item) => item.id)).toEqual([SERIES_TWO, SERIES])
    expect(page.total).toBe(2)
  })

  it('says of each row where the caller stands with it, a series by its episodes', async () => {
    await store.setWatchlisted('ann', SERIES, true)
    await store.setWatchlisted('ann', MOVIE, true)
    await store.setWatchlisted('bob', SERIES, true)
    // The state comes with the index of the library, which any browsed list builds.
    await browser.browse('ann', { section: 'series' })
    const states = async (userId: string): Promise<Record<string, string | undefined>> =>
      Object.fromEntries(
        (await browser.listWatchlist(userId, {})).items.map((item) => [item.id, item.watchState]),
      )
    expect(await states('ann')).toEqual({ [SERIES]: 'unwatched', [MOVIE]: 'unwatched' })
    await store.setProgress('ann', {
      itemId: EPISODE,
      positionMs: 60_000,
      durationMs: 3_000_000,
      updatedAt: (clock += 10),
    })
    expect((await states('ann'))[SERIES]).toBe('inProgress')
    await store.markWatched('ann', { itemId: SERIES, watched: true, updatedAt: (clock += 10) })
    await store.markWatched('ann', { itemId: MOVIE, watched: true, updatedAt: (clock += 10) })
    expect(await states('ann')).toEqual({ [SERIES]: 'watched', [MOVIE]: 'watched' })
    expect(await states('bob')).toEqual({ [SERIES]: 'unwatched' })
    const listed = await browser.browse('ann', { section: 'series' })
    expect(listed.items.find((item) => item.id === SERIES)?.watchState).toBe('watched')
  })
})
