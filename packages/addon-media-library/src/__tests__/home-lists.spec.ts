import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LibraryDb } from '../db.js'
import { LibraryBrowser, type BrowseInput } from '../library-browser.js'
import { LibraryStore } from '../library-store.js'
import { ITEMS, PROGRESS, WATCHLIST, type ItemRow } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'
import { asDb, itemRow } from './plex-fixtures.js'

/** The shelves of the home and the full list behind each: one rule, so the two never disagree. */

const filed = (id: string): string => `/lib/${id}.mkv`

function title(
  id: string,
  kind: ItemRow['kind'],
  addedAt: number,
  over: Partial<ItemRow> = {},
): ItemRow {
  const plays = kind === 'movie' || kind === 'video'
  return itemRow({
    id,
    kind,
    title: id,
    addedAt,
    recentAt: addedAt,
    filePath: plays ? filed(id) : null,
    ...over,
  })
}

function under(
  parentId: string,
  kind: 'episode' | 'video',
  n: number,
  over: Partial<ItemRow> = {},
): ItemRow {
  const id = `${parentId}-${n}`
  return itemRow({
    id,
    kind,
    title: id,
    parentId,
    topLevel: false,
    seasonNumber: kind === 'episode' ? 1 : null,
    episodeNumber: kind === 'episode' ? n : null,
    filePath: filed(id),
    ...over,
  })
}

const NO_FILE = { filePath: null } as const

const LIBRARY: readonly ItemRow[] = [
  title('film-monitored', 'movie', 100, NO_FILE),
  title('film-new', 'movie', 90),
  title('film-old', 'movie', 10),
  title('show-empty', 'series', 95),
  under('show-empty', 'episode', 1, NO_FILE),
  title('show-airing', 'series', 80),
  under('show-airing', 'episode', 1),
  under('show-airing', 'episode', 2),
  under('show-airing', 'episode', 3, NO_FILE),
  title('show-two', 'series', 70),
  under('show-two', 'episode', 1),
  under('show-two', 'episode', 2),
  title('album', 'album', 60),
  under('album', 'video', 1),
  under('album', 'video', 2),
  title('clip', 'video', 50),
]

describe('the home’s shelves and their full lists', () => {
  let real: RealDb
  let store: LibraryStore
  let browser: LibraryBrowser
  let clock = 1_000
  const logger = recordingLogger()

  const storeOver = (db: LibraryDb): LibraryStore =>
    new LibraryStore(
      db,
      logger,
      () => 'en',
      () => (clock += 10),
    )
  const seed = (rows: readonly ItemRow[]): Promise<void> =>
    real.db.upsertMany(
      ITEMS,
      ['id'],
      rows.map((row) => asDb({ translations: null, details: null, recentAt: null, ...row })),
    )
  const start = (itemId: string) =>
    store.setProgress('ann', {
      itemId,
      positionMs: 60_000,
      durationMs: 3_000_000,
      updatedAt: (clock += 10),
    })
  const finish = (itemId: string) =>
    store.markWatched('ann', { itemId, watched: true, updatedAt: (clock += 10) })
  const listed = async (input: Parameters<LibraryBrowser['browse']>[1]) =>
    (await browser.browse('ann', input)).items.map((item) => item.id)
  /** The titles of the Continue shelf: an episode speaks for its series, a video for its album. */
  const continueShelf = async () =>
    (await store.listContinue('ann')).map(({ item }) => item.seriesId ?? item.albumId ?? item.id)
  const CONTINUE = {
    section: 'titles',
    shelf: 'continue',
    sort: { by: 'watched', direction: 'desc' },
    filters: { states: ['inProgress'] },
  } satisfies BrowseInput
  const RECENT = {
    section: 'titles',
    shelf: 'recent',
    sort: { by: 'added', direction: 'desc' },
  } as const

  beforeEach(async () => {
    real = await openRealDb()
    clock = 1_000
    store = storeOver(real.db)
    await store.init()
    browser = new LibraryBrowser(store)
    await seed(LIBRARY)
  })
  afterEach(() => real.close())

  describe('what can be played', () => {
    it('a shelf leaves out what has no file, and so do its counts; the section still lists it', async () => {
      const page = await browser.browse('ann', {
        section: 'movies',
        playable: true,
        sort: { by: 'added', direction: 'desc' },
      })
      expect(page.items.map((item) => item.id)).toEqual(['film-new', 'film-old'])
      expect([page.total, page.sectionTotal]).toEqual([2, 2])
      expect(page.facets.states[0]).toEqual({ value: 'unwatched', count: 2 })
      expect(await listed({ section: 'movies' })).toContain('film-monitored')
      expect(await listed({ section: 'series', playable: true })).toEqual([
        'show-airing',
        'show-two',
      ])
      expect(await listed({ section: 'series' })).toContain('show-empty')
    })

    it('a film whose file arrives is on the shelf, one whose file goes leaves it', async () => {
      const shelf = () => listed({ section: 'movies', playable: true })
      expect(await shelf()).toEqual(['film-new', 'film-old'])
      await seed([title('film-monitored', 'movie', 100), title('film-old', 'movie', 10, NO_FILE)])
      expect(await shelf()).toEqual(['film-monitored', 'film-new'])
    })

    it('a series whose every available episode is watched is watched, whatever has no file yet', async () => {
      const toFinish = () =>
        listed({ section: 'series', playable: true, filters: { states: ['inProgress'] } })
      await finish('show-airing-1')
      expect(await toFinish()).toEqual(['show-airing'])
      await finish('show-airing-2')
      expect(await toFinish()).toEqual([])
      expect(await listed({ section: 'series', filters: { states: ['watched'] } })).toEqual([
        'show-airing',
      ])
      await seed([under('show-airing', 'episode', 3)])
      expect(await toFinish()).toEqual(['show-airing'])
    })
  })

  describe('the whole of Recently added', () => {
    it('holds what the shelf holds, in its order: albums and videos too, nothing without a file', async () => {
      const shelf = (await store.listRecentlyAdded('ann', 50)).map((item) => item.id)
      expect(shelf).toEqual(['film-new', 'show-airing', 'show-two', 'album', 'clip', 'film-old'])
      expect(await listed(RECENT)).toEqual(shelf)
    })
  })

  describe('the whole of Continue watching', () => {
    beforeEach(async () => {
      await start('film-old')
      await start('album-1')
      await start('clip')
      await finish('show-two-1')
      await start('show-airing-2')
      await start('film-new')
    })

    it('holds what the shelf holds, in its order: videos, and a series waiting on its next episode', async () => {
      const shelf = await continueShelf()
      expect(shelf).toEqual(['film-new', 'show-airing', 'show-two', 'clip', 'album', 'film-old'])
      expect(await listed(CONTINUE)).toEqual(shelf)
    })

    it('hides a removed title, which stays in its section as one in progress', async () => {
      await store.dismissContinue('ann', 'film-new')
      await store.dismissContinue('ann', 'show-airing-2')
      const shelf = await continueShelf()
      expect(shelf).toEqual(['show-two', 'clip', 'album', 'film-old'])
      expect(await listed(CONTINUE)).toEqual(shelf)
      expect(await listed({ section: 'movies', filters: { states: ['inProgress'] } })).toEqual([
        'film-new',
        'film-old',
      ])
      expect(await listed({ section: 'series', filters: { states: ['inProgress'] } })).toContain(
        'show-airing',
      )
      await start('film-new')
      expect(await listed(CONTINUE)).toEqual(['film-new', ...shelf])
    })

    it('is read page by page, each title once', async () => {
      const seen: string[] = []
      let cursor: string | null = null
      do {
        const page = await browser.browse('ann', {
          ...CONTINUE,
          limit: 2,
          ...(cursor === null ? {} : { cursor }),
        })
        expect(page.total).toBe(6)
        seen.push(...page.items.map((item) => item.id))
        cursor = page.nextCursor
      } while (cursor !== null)
      expect(seen).toEqual(await continueShelf())
    })

    it('goes past the length of the shelf', async () => {
      const many = Array.from({ length: 30 }, (_, n) => title(`more-${n}`, 'movie', 1))
      await seed(many)
      for (const row of many) await start(row.id)
      expect(await store.listContinue('ann')).toHaveLength(20)
      expect((await browser.browse('ann', CONTINUE)).total).toBe(36)
    })

    it('leaves out what is hidden from the person, and is each person’s own', async () => {
      await store.setItemBlocks('film-new', ['ann'])
      expect(await listed(CONTINUE)).not.toContain('film-new')
      expect((await browser.browse('bob', CONTINUE)).total).toBe(0)
    })
  })

  describe('without the index of the library', () => {
    /** The real door that counts the walks an index is built with and refuses them. */
    const door = (): { db: LibraryDb; walks: () => number } => {
      let walks = 0
      return {
        walks: () => walks,
        db: {
          ...real.db,
          query: async (collection, filter, columns) => {
            if (collection === ITEMS && columns !== undefined) {
              walks += 1
              throw new Error('index not available')
            }
            return real.db.query(collection, filter, columns)
          },
        },
      }
    }

    beforeEach(async () => {
      for (const id of ['film-new', 'show-two', 'film-old'])
        await store.setWatchlisted('ann', id, true)
      await real.db.upsertMany(
        WATCHLIST,
        ['userId', 'itemId'],
        [{ userId: 'ann', itemId: 'gone', addedAt: 99_999_999 }],
      )
      await store.setItemBlocks('film-old', ['ann'])
    })

    it('My list answers from its own rows: same titles, no watched state, and builds nothing', async () => {
      const { db, walks } = door()
      const page = await new LibraryBrowser(storeOver(db)).listWatchlist('ann', { limit: 1 })
      expect(page.items.map((item) => item.id)).toEqual(['show-two'])
      expect(page.total).toBe(2)
      expect(page.items[0]).not.toHaveProperty('watchState')
      expect(walks()).toBe(0)
    })

    it('says the watched state once a list has built the index', async () => {
      expect((await browser.listWatchlist('ann', {})).items[0]).not.toHaveProperty('watchState')
      await browser.browse('ann', { section: 'movies' })
      expect((await browser.listWatchlist('ann', {})).items[0]?.watchState).toBe('unwatched')
    })

    it('My list keeps answering, and says why in the log, when the watched marks cannot be read', async () => {
      let lost = false
      const flaky: LibraryDb = {
        ...real.db,
        query: async (collection, filter, columns) => {
          if (lost && collection === PROGRESS && columns !== undefined)
            throw new Error('progress not available')
          return real.db.query(collection, filter, columns)
        },
      }
      const shared = new LibraryBrowser(storeOver(flaky))
      await shared.browse('bob', { section: 'movies' })
      lost = true
      const page = await shared.listWatchlist('ann', {})
      expect(page.total).toBe(2)
      expect(page.items[0]).not.toHaveProperty('watchState')
      expect(logger.lines.some((line) => line.message.includes('watched state'))).toBe(true)
    })

    it('says who may see a title the way every list does', async () => {
      const { db, walks } = door()
      const shared = new LibraryBrowser(storeOver(db))
      expect(await shared.sees('ann', 'show-two')).toBe(true)
      expect(await shared.sees('ann', 'film-old')).toBe(false)
      expect(await shared.sees('bob', 'film-old')).toBe(true)
      expect(await shared.sees('ann', 'gone')).toBe(false)
      expect(await shared.sees('ann', 'show-two-1')).toBe(false)
      expect(walks()).toBe(0)
    })
  })
})
