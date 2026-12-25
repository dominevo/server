import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createItemBlockHandlers } from '../item-blocks.js'
import { LibraryBrowser } from '../library-browser.js'
import { LibraryStore } from '../library-store.js'
import { BLOCKS } from '../rows.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MOVIE = 'arr-movies:m:7'
const SERIES = 'arr-series:s:1'
const SERIES_TWO = 'arr-series:s:2'
const EPISODE = 'arr-series:e:101'

describe('item blocks over the real SQLite store', () => {
  let real: RealDb
  let store: LibraryStore
  const logger = recordingLogger()
  const ids = (rows: readonly { readonly id: string }[]): string[] => rows.map((row) => row.id)

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
  })
  afterEach(() => real.close())

  it('nothing is hidden by default', async () => {
    expect(ids((await store.listSeries('ann')).items)).toContain(SERIES)
    expect(await store.getItem('ann', MOVIE)).not.toBeNull()
  })

  it('a blocked series vanishes from lists with an honest total; another user is unaffected', async () => {
    const before = await store.listSeries('ann')
    await store.setItemBlocks(SERIES, ['ann'])
    const page = await store.listSeries('ann')
    expect(ids(page.items)).not.toContain(SERIES)
    expect(page.total).toBe(before.total - 1)
    expect(ids((await store.listSeries('bob')).items)).toContain(SERIES)
    expect((await store.listSeries('bob')).total).toBe(before.total)
  })

  it('a blocked movie vanishes from movies, search and details', async () => {
    const title = (await store.getItem('ann', MOVIE))?.title ?? ''
    await store.setItemBlocks(MOVIE, ['ann'])
    expect(ids((await store.listMovies('ann')).items)).not.toContain(MOVIE)
    expect(ids(await store.search('ann', title))).not.toContain(MOVIE)
    expect(ids(await store.search('bob', title))).toContain(MOVIE)
    expect(await store.getItem('ann', MOVIE)).toBeNull()
    expect(await store.getItemDetails('ann', MOVIE)).toBeNull()
    expect(await store.getItemDetails('bob', MOVIE)).not.toBeNull()
  })

  it('a series block hides its seasons, episodes and the episode itself', async () => {
    expect((await store.listSeasons('ann', SERIES)).length).toBeGreaterThan(0)
    await store.setItemBlocks(SERIES, ['ann'])
    expect(await store.listSeasons('ann', SERIES)).toEqual([])
    expect(await store.listEpisodes('ann', SERIES, 1)).toEqual([])
    expect(await store.getItem('ann', EPISODE)).toBeNull()
    expect(await store.getItemDetails('ann', EPISODE)).toBeNull()
    expect((await store.listSeasons('bob', SERIES)).length).toBeGreaterThan(0)
  })

  it('recently added keeps its length when the newest are blocked', async () => {
    // Only the movie and the first series have a file: one is blocked, the other still fills the row.
    const all = ids(await store.listRecentlyAdded('ann', 1))
    expect(all).toHaveLength(1)
    await store.setItemBlocks(all[0] ?? '', ['ann'])
    const after = ids(await store.listRecentlyAdded('ann', 1))
    expect(after).toHaveLength(1)
    expect(after).not.toContain(all[0])
  })

  it('the watchlist drops a blocked item and its total follows', async () => {
    await store.setWatchlisted('ann', SERIES, true)
    await store.setWatchlisted('ann', MOVIE, true)
    await store.setItemBlocks(SERIES, ['ann'])
    const list = await new LibraryBrowser(store).listWatchlist('ann', {})
    expect(ids(list.items)).toEqual([MOVIE])
    expect(list.total).toBe(1)
  })

  it('continue watching skips blocked items and still fills the row', async () => {
    await store.setProgress('ann', {
      itemId: EPISODE,
      positionMs: 5_000,
      durationMs: 100_000,
      updatedAt: 300,
    })
    await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 5_000,
      durationMs: 100_000,
      updatedAt: 200,
    })
    await store.setItemBlocks(SERIES, ['ann'])
    expect(ids((await store.listContinue('ann', 1)).map((entry) => entry.item))).toEqual([MOVIE])
    expect(ids((await store.listContinue('bob', 1)).map((entry) => entry.item))).toEqual([])
  })

  it('progress and watchlist writes on a blocked item are refused, and its progress reads null', async () => {
    await store.setProgress('ann', {
      itemId: MOVIE,
      positionMs: 5_000,
      durationMs: 100_000,
      updatedAt: 100,
    })
    await store.setItemBlocks(MOVIE, ['ann'])
    expect(await store.getProgress('ann', MOVIE)).toBeNull()
    await expect(
      store.setProgress('ann', { itemId: MOVIE, positionMs: 1, durationMs: 10, updatedAt: 999 }),
    ).rejects.toThrow(/unknown item/)
    await expect(store.markWatched('ann', { itemId: MOVIE, updatedAt: 999 })).rejects.toThrow(
      /unknown item/,
    )
    await expect(store.setWatchlisted('ann', MOVIE, true)).rejects.toThrow(/unknown item/)
    await store.setItemBlocks(SERIES, ['ann'])
    await expect(store.markWatched('ann', { itemId: SERIES, updatedAt: 999 })).rejects.toThrow(
      /unknown item/,
    )
    await expect(
      store.setProgress('ann', { itemId: EPISODE, positionMs: 1, durationMs: 10, updatedAt: 999 }),
    ).rejects.toThrow(/unknown item/)
    expect(await store.getProgress('bob', MOVIE)).toBeNull()
    await expect(store.markWatched('bob', { itemId: MOVIE, updatedAt: 5 })).resolves.toBeTruthy()
  })

  it('markWatched on a series skips nothing visible and never touches a blocked user’s episodes', async () => {
    await store.setItemBlocks(SERIES_TWO, ['ann'])
    await expect(store.markWatched('ann', { itemId: SERIES_TWO, updatedAt: 9 })).rejects.toThrow()
    await expect(store.markWatched('ann', { itemId: SERIES, updatedAt: 9 })).resolves.toBeTruthy()
  })

  describe('the admin actions', () => {
    const users = [
      { id: 'ann', username: 'Ann' },
      { id: 'bob', username: 'Bob' },
    ]
    const handlers = (): ReturnType<typeof createItemBlockHandlers> =>
      createItemBlockHandlers(
        store,
        async () => users,
        () => 'en',
      )

    it('setItemBlocks replaces the set; empty unblocks; logs the change', async () => {
      const admin = handlers()
      await admin.setItemBlocks({ itemId: MOVIE, userIds: ['ann', 'bob'] })
      await admin.setItemBlocks({ itemId: MOVIE, userIds: ['bob'] })
      expect(await store.getItem('ann', MOVIE)).not.toBeNull()
      expect(await store.getItem('bob', MOVIE)).toBeNull()
      const [row] = await admin.listItemBlocks()
      expect(row).toMatchObject({
        itemId: MOVIE,
        kind: 'movie',
        users: [{ id: 'bob', username: 'Bob' }],
      })
      await admin.setItemBlocks({ itemId: MOVIE, userIds: [] })
      expect(await admin.listItemBlocks()).toEqual([])
      expect(
        logger.lines.some(
          (line) => line.message === 'item blocks replaced' && line.tags['itemId'] === MOVIE,
        ),
      ).toBe(true)
    })

    it('refuses an unknown item and an episode; a vanished user is listed by id', async () => {
      const admin = handlers()
      await expect(admin.setItemBlocks({ itemId: 'nope', userIds: ['ann'] })).rejects.toThrow(
        /unknown item/,
      )
      await expect(admin.setItemBlocks({ itemId: EPISODE, userIds: ['ann'] })).rejects.toThrow(
        /not a series or a movie/,
      )
      // Hidden from somebody whose account is gone since.
      await store.setItemBlocks(SERIES, ['ghost'])
      expect((await admin.listItemBlocks())[0]?.users).toEqual([{ id: 'ghost', username: 'ghost' }])
      expect(await admin.listBlockableUsers()).toEqual(users)
    })

    it('refuses an unknown person and writes nothing; one already stored for that title may stay', async () => {
      const admin = handlers()
      await store.setItemBlocks(SERIES, ['ghost'])
      for (const userIds of [['ghost'], ['ann', '[]']])
        await expect(admin.setItemBlocks({ itemId: MOVIE, userIds })).rejects.toThrow(
          /^unknown-user: /,
        )
      expect(await store.getItem('ann', MOVIE)).not.toBeNull()
      // The screen sends back whoever it was told is stored.
      await admin.setItemBlocks({ itemId: SERIES, userIds: ['ghost', 'ann'] })
      expect((await admin.listItemBlocks())[0]?.users.map((user) => user.id)).toEqual([
        'ann',
        'ghost',
      ])
    })

    it.each([
      ['nobody', []],
      ['one person', ['ann']],
    ])('a title hidden by a row without a readable person is listed, and repaired by hiding it from %s', async (_n, userIds) => {
      const admin = handlers()
      // The store hands both back as values and not as text.
      for (const userId of ['[]', '{ "a": 1 }']) await store.setItemBlocks(MOVIE, [userId, 'bob'])
      await real.db.upsertMany(
        BLOCKS,
        ['userId', 'itemId'],
        [{ userId: '[]', itemId: MOVIE, blockedAt: 1 }],
      )
      for (const userId of ['ann', 'root']) expect(await store.getItem(userId, MOVIE)).toBeNull()
      expect(await admin.listItemBlocks()).toMatchObject([
        { itemId: MOVIE, kind: 'movie', users: [{ id: 'bob', username: 'Bob' }] },
      ])
      await admin.setItemBlocks({ itemId: MOVIE, userIds })
      expect(await real.db.count(BLOCKS)).toBe(userIds.length)
      expect(await store.getItem('root', MOVIE)).not.toBeNull()
      expect(await store.getItem('bob', MOVIE)).not.toBeNull()
    })
  })
})
