import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowseCursorError } from '../browse.js'
import { READ_ALL_PAGE, type LibraryDb } from '../db.js'
import { LibraryBrowser } from '../library-browser.js'
import { LibraryStore } from '../library-store.js'
import { BLOCKS, ITEMS, PROGRESS, type ItemRow } from '../rows.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, arrAnswers, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'
import { asDb, itemRow } from './plex-fixtures.js'

/** Browse and search read one index in memory; these pin what a caller gets from it. */

const PHOTO = 'https://image.tmdb.org/t/p/w185/face.jpg'

const details = (over: Partial<NonNullable<ItemRow['details']>>): ItemRow['details'] => ({
  genres: {},
  runtimeMinutes: null,
  certification: null,
  creators: [],
  directors: [],
  writers: [],
  cast: [],
  guestStars: [],
  ...over,
})

const movie = (id: string, title: string, over: Partial<ItemRow> = {}): ItemRow =>
  itemRow({ id, kind: 'movie', title, ...over })

const episode = (id: string, parentId: string, number: number, title: string): ItemRow =>
  itemRow({
    id,
    kind: 'episode',
    title,
    parentId,
    seasonNumber: 1,
    episodeNumber: number,
    topLevel: false,
  })

const mark = (userId: string, itemId: string, watched: boolean, updatedAt = 10) => ({
  userId,
  itemId,
  positionMs: watched ? 9_500 : 4_000,
  durationMs: 10_000,
  updatedAt,
  watched,
})

const LIBRARY: readonly ItemRow[] = [
  movie('m-amber', 'Amber Road', {
    year: 1994,
    addedAt: 40,
    recentAt: 40,
    details: details({
      genres: { en: ['Drama', 'Crime'], it: ['Drammatico', 'Crimine'] },
      cast: [
        { id: 1, name: 'Élodie Marchetti', photo: PHOTO, character: null, order: 0 },
        { id: 2, name: 'Sam Ortega', photo: null, character: null, order: 1 },
      ],
      directors: [{ id: 3, name: 'Nora Castellan', photo: null }],
    }),
  }),
  movie('m-birch', 'The Birch Line', {
    year: 2011,
    addedAt: 30,
    recentAt: 30,
    translations: { it: { title: 'Zona di betulle', overview: null } },
    details: details({
      genres: { en: ['Drama'] },
      cast: [{ id: 1, name: 'Élodie Marchetti', photo: null, character: null, order: 0 }],
    }),
  }),
  movie('m-cedar', 'Cedar', {
    year: 2015,
    addedAt: 20,
    recentAt: 20,
    details: details({ genres: { en: ['Comedy'] } }),
  }),
  movie('m-dune', 'Sand Castle', { year: null, addedAt: 10, recentAt: 10 }),
  itemRow({
    id: 's-harbor',
    kind: 'series',
    title: 'Harbor Lights',
    year: 2019,
    details: details({
      genres: { en: ['Drama'] },
      cast: [{ id: 2, name: 'Sam Ortega', photo: null, character: null, order: 0 }],
    }),
  }),
  episode('e-h1', 's-harbor', 1, 'The Castle Gate'),
  episode('e-h2', 's-harbor', 2, 'Low Tide'),
  itemRow({ id: 's-quay', kind: 'series', title: 'Quay Nine', year: 2021 }),
  episode('e-q1', 's-quay', 1, 'Castles in the Air'),
]

describe('browse and search of the library', () => {
  let real: RealDb
  let store: LibraryStore
  let browser: LibraryBrowser
  const logger = recordingLogger()

  /** One statement shape for every row: the optional columns are always named. */
  const seed = (rows: readonly ItemRow[]): Promise<void> =>
    real.db.upsertMany(
      ITEMS,
      ['id'],
      rows.map((row) => asDb({ translations: null, details: null, recentAt: null, ...row })),
    )
  const movieIds = async (
    userId: string,
    over: Parameters<LibraryBrowser['browse']>[1] | object = {},
  ) => (await browser.browse(userId, { section: 'movies', ...over })).items.map((item) => item.id)

  beforeEach(async () => {
    real = await openRealDb()
    logger.lines.length = 0
    store = new LibraryStore(real.db, logger, () => 'en')
    await store.init()
    browser = new LibraryBrowser(store)
    await seed(LIBRARY)
  })
  afterEach(() => real.close())

  describe('paging', () => {
    it('walks a section page by page: every title once, in order, and the end says so', async () => {
      const first = await browser.browse('ann', { section: 'movies', limit: 2 })
      expect(first.items.map((item) => item.id)).toEqual(['m-amber', 'm-birch'])
      expect(first.total).toBe(4)
      expect(first.nextCursor).not.toBeNull()
      const second = await browser.browse('ann', {
        section: 'movies',
        limit: 2,
        cursor: first.nextCursor ?? undefined,
      })
      expect(second.items.map((item) => item.id)).toEqual(['m-cedar', 'm-dune'])
      expect(second.nextCursor).toBeNull()
    })

    it('a library that changes between two pages repeats no title and skips none', async () => {
      const first = await browser.browse('ann', { section: 'movies', limit: 2 })
      // One title lands BEFORE the place the list was left at, one already read goes away.
      await seed([movie('m-aaa', 'Aardvark Hours')])
      await real.db.deleteWhere(ITEMS, { where: { id: 'm-amber' } })
      const second = await browser.browse('ann', {
        section: 'movies',
        limit: 10,
        cursor: first.nextCursor ?? undefined,
      })
      // By row number the second page would start at 'm-birch' again (the list lost one and gained one before it).
      expect(second.items.map((item) => item.id)).toEqual(['m-cedar', 'm-dune'])
    })

    it('a page is bounded however large the section is', async () => {
      await seed(Array.from({ length: 150 }, (_, n) => movie(`m-x${n}`, `Filler ${n}`)))
      const page = await browser.browse('ann', { section: 'movies' })
      expect(page.items.length).toBe(60)
      expect(page.total).toBe(154)
    })

    it('refuses a cursor it cannot read, and one that belongs to another order', async () => {
      await expect(
        browser.browse('ann', { section: 'movies', cursor: 'not-a-cursor' }),
      ).rejects.toBeInstanceOf(BrowseCursorError)
      const byTitle = await browser.browse('ann', { section: 'movies', limit: 1 })
      await expect(
        browser.browse('ann', {
          section: 'movies',
          cursor: byTitle.nextCursor ?? undefined,
          sort: { by: 'year', direction: 'desc' },
        }),
      ).rejects.toBeInstanceOf(BrowseCursorError)
    })
  })

  describe('order', () => {
    it('by title follows the title shown in the language asked for', async () => {
      expect(await movieIds('ann', { language: 'it' })).toEqual([
        'm-amber',
        'm-cedar',
        'm-dune',
        'm-birch',
      ])
      expect(await movieIds('ann', { sort: { by: 'title', direction: 'desc' } })).toEqual([
        'm-dune',
        'm-cedar',
        'm-birch',
        'm-amber',
      ])
    })

    it('by year puts a title without a year last, whichever way it runs', async () => {
      expect(await movieIds('ann', { sort: { by: 'year', direction: 'desc' } })).toEqual([
        'm-cedar',
        'm-birch',
        'm-amber',
        'm-dune',
      ])
      expect(await movieIds('ann', { sort: { by: 'year', direction: 'asc' } })).toEqual([
        'm-amber',
        'm-birch',
        'm-cedar',
        'm-dune',
      ])
    })

    it('by added and by last watched page through with the cursor', async () => {
      expect(await movieIds('ann', { sort: { by: 'added', direction: 'desc' } })).toEqual([
        'm-amber',
        'm-birch',
        'm-cedar',
        'm-dune',
      ])
      await real.db.upsertMany(
        PROGRESS,
        ['userId', 'itemId'],
        [mark('ann', 'm-cedar', true, 500), mark('ann', 'm-dune', false, 900)],
      )
      const sort = { by: 'watched', direction: 'desc' } as const
      const first = await browser.browse('ann', { section: 'movies', sort, limit: 3 })
      expect(first.items.map((item) => item.id)).toEqual(['m-dune', 'm-cedar', 'm-amber'])
      const rest = await browser.browse('ann', {
        section: 'movies',
        sort,
        cursor: first.nextCursor ?? undefined,
      })
      expect(rest.items.map((item) => item.id)).toEqual(['m-birch'])
    })

    it('the letters open the list on their first title, only when ordered by title', async () => {
      const page = await browser.browse('ann', { section: 'movies' })
      // "The Birch Line" is filed under B: the article is not its letter.
      expect(page.letters.map((entry) => entry.letter)).toEqual(['A', 'B', 'C', 'S'])
      const fromC = page.letters.find((entry) => entry.letter === 'C')
      expect(await movieIds('ann', { cursor: fromC?.cursor })).toEqual(['m-cedar', 'm-dune'])
      const byYear = await browser.browse('ann', {
        section: 'movies',
        sort: { by: 'year', direction: 'desc' },
      })
      expect(byYear.letters).toEqual([])
    })
  })

  describe('titles outside the alphabet', () => {
    beforeEach(async () => {
      await seed([
        movie('m-digit', '12 Lanterns'),
        movie('m-sign', '...And Then'),
        movie('m-accent', 'Élan'),
        movie('m-kana', 'かぜのうた'),
        movie('m-cyr', 'Берег'),
      ])
    })

    it('digits and signs get one entry before the letters, other scripts one after them', async () => {
      const page = await browser.browse('ann', { section: 'movies' })
      expect(page.letters.map((entry) => entry.letter)).toEqual(['#', 'A', 'B', 'C', 'E', 'S', '…'])
      const before = page.letters.find((entry) => entry.letter === '#')
      const after = page.letters.find((entry) => entry.letter === '…')
      const all = await movieIds('ann')
      expect(await movieIds('ann', { cursor: before?.cursor })).toEqual(all)
      const tail = await movieIds('ann', { cursor: after?.cursor })
      expect(tail.toSorted()).toEqual(['m-cyr', 'm-kana'])
      expect(all.slice(-2)).toEqual(tail)
    })

    it('going from Z the same entries come in the other order', async () => {
      const page = await browser.browse('ann', {
        section: 'movies',
        sort: { by: 'title', direction: 'desc' },
      })
      expect(page.letters.map((entry) => entry.letter)).toEqual(['…', 'S', 'E', 'C', 'B', 'A', '#'])
    })
  })

  describe('a cursor the hub emits is one it accepts', () => {
    const LONG = `${'Meridian '.repeat(34)}end`
    const KANJI = '風'.repeat(260)
    const walk = async (sort: { by: 'title' | 'added'; direction: 'asc' | 'desc' }) => {
      const ids: string[] = []
      let cursor: string | undefined
      for (let guard = 0; guard < 40; guard += 1) {
        const page = await browser.browse('ann', {
          section: 'movies',
          limit: 1,
          sort,
          ...(cursor === undefined ? {} : { cursor }),
        })
        ids.push(...page.items.map((item) => item.id))
        for (const entry of page.letters) expect(entry.cursor.length).toBeLessThanOrEqual(600)
        if (page.nextCursor === null) return ids
        expect(page.nextCursor.length).toBeLessThanOrEqual(600)
        cursor = page.nextCursor
      }
      throw new Error('the walk did not end')
    }

    beforeEach(async () => {
      expect(LONG.length).toBeGreaterThan(300)
      await seed([
        // Three titles equal for longer than any ordering key: only the id tells them apart.
        movie('m-long-b', `${LONG} B`, { addedAt: 5 }),
        movie('m-long-a', `${LONG} A`, { addedAt: 5 }),
        movie('m-long-c', `${LONG} C`, { addedAt: 5 }),
        movie('m-kanji-2', `${KANJI}二`, { addedAt: 5 }),
        movie('m-kanji-1', `${KANJI}一`, { addedAt: 5 }),
        movie('m-pair', `${'a'.repeat(39)}😀😀 tail`),
      ])
    })

    it('with a 300-character title and a long CJK one: every title once, both ways', async () => {
      const up = await walk({ by: 'title', direction: 'asc' })
      expect(up).toHaveLength(10)
      expect(new Set(up).size).toBe(10)
      expect(up.filter((id) => id.startsWith('m-long'))).toEqual([
        'm-long-a',
        'm-long-b',
        'm-long-c',
      ])
      expect(up.filter((id) => id.startsWith('m-kanji'))).toEqual(['m-kanji-1', 'm-kanji-2'])
      const down = await walk({ by: 'title', direction: 'desc' })
      expect(down).toEqual(up.toReversed())
    })

    it('under another order too, where the title only breaks ties', async () => {
      const ids = await walk({ by: 'added', direction: 'desc' })
      expect(ids).toHaveLength(10)
      expect(new Set(ids).size).toBe(10)
    })
  })

  describe('filters and their counts', () => {
    it('each field counts what ticking a value would show, under the other fields', async () => {
      const page = await browser.browse('ann', {
        section: 'movies',
        filters: { genres: ['Drama'] },
      })
      expect(page.items.map((item) => item.id)).toEqual(['m-amber', 'm-birch'])
      expect(page.total).toBe(2)
      expect(page.sectionTotal).toBe(4)
      // Genres ignore their own choice: Comedy still says 1, though the list shows dramas.
      expect(page.facets.genres).toEqual([
        { value: 'Comedy', count: 1 },
        { value: 'Crime', count: 1 },
        { value: 'Drama', count: 2 },
      ])
      // Decades honour the genre choice: 2010 holds one drama, not the comedy.
      expect(page.facets.decades).toEqual([
        { value: 2010, count: 1 },
        { value: 1990, count: 1 },
      ])
    })

    it('a group never loses a value to the other groups: what the section holds is listed, at zero', async () => {
      const page = await browser.browse('ann', {
        section: 'movies',
        filters: { genres: ['Comedy'], decades: [1990] },
      })
      expect(page.total).toBe(0)
      expect(page.facets.genres).toEqual([
        { value: 'Comedy', count: 0 },
        { value: 'Crime', count: 1 },
        { value: 'Drama', count: 1 },
      ])
      expect(page.facets.decades).toEqual([
        { value: 2010, count: 1 },
        { value: 1990, count: 0 },
      ])
    })

    it('values of one field are alternatives, fields add up', async () => {
      expect(await movieIds('ann', { filters: { decades: [1990, 2010] } })).toEqual([
        'm-amber',
        'm-birch',
        'm-cedar',
      ])
      expect(
        await movieIds('ann', { filters: { decades: [1990, 2010], genres: ['Comedy'] } }),
      ).toEqual(['m-cedar'])
    })

    it('genre names come in the language asked for', async () => {
      const page = await browser.browse('ann', {
        section: 'movies',
        language: 'it',
        filters: { genres: ['Crimine'] },
      })
      expect(page.items.map((item) => item.id)).toEqual(['m-amber'])
    })

    it('videos carry no genre: the section offers none and a genre choice narrows nothing', async () => {
      await seed([itemRow({ id: 'v-1', kind: 'video', title: 'Clip' })])
      const page = await browser.browse('ann', {
        section: 'videos',
        filters: { genres: ['Drama'] },
      })
      expect(page.items.map((item) => item.id)).toEqual(['v-1'])
      expect(page.facets.genres).toEqual([])
    })
  })

  describe("the caller's own state", () => {
    beforeEach(async () => {
      await real.db.upsertMany(
        PROGRESS,
        ['userId', 'itemId'],
        [
          mark('ann', 'm-amber', true),
          mark('ann', 'm-birch', false),
          mark('ann', 'e-h1', true),
          mark('bob', 'm-cedar', true),
          mark('bob', 'e-h1', true),
          mark('bob', 'e-h2', true),
        ],
      )
    })

    it('is read from the rows of the person asking, never from another person', async () => {
      const ann = await browser.browse('ann', { section: 'movies' })
      expect(ann.facets.states).toEqual([
        { value: 'unwatched', count: 2 },
        { value: 'inProgress', count: 1 },
        { value: 'watched', count: 1 },
      ])
      expect(await movieIds('ann', { filters: { states: ['watched'] } })).toEqual(['m-amber'])
      expect(await movieIds('bob', { filters: { states: ['watched'] } })).toEqual(['m-cedar'])
    })

    it('a series is judged by its episodes: all watched, some, none', async () => {
      const seriesOf = async (userId: string, state: 'watched' | 'inProgress' | 'unwatched') =>
        (
          await browser.browse(userId, { section: 'series', filters: { states: [state] } })
        ).items.map((item) => item.id)
      expect(await seriesOf('ann', 'inProgress')).toEqual(['s-harbor'])
      expect(await seriesOf('bob', 'watched')).toEqual(['s-harbor'])
      expect(await seriesOf('bob', 'unwatched')).toEqual(['s-quay'])
    })

    it('follows a mark written after the list was read', async () => {
      expect(await movieIds('ann', { filters: { states: ['watched'] } })).toEqual(['m-amber'])
      await real.db.upsertMany(PROGRESS, ['userId', 'itemId'], [mark('ann', 'm-cedar', true)])
      expect(await movieIds('ann', { filters: { states: ['watched'] } })).toEqual([
        'm-amber',
        'm-cedar',
      ])
    })
  })

  describe('what a person may not see', () => {
    beforeEach(async () => {
      await real.db.upsertMany(
        BLOCKS,
        ['userId', 'itemId'],
        [
          { userId: 'kid', itemId: 'm-amber', blockedAt: 1 },
          { userId: 'kid', itemId: 's-harbor', blockedAt: 1 },
        ],
      )
    })

    it('is out of the list, of every count and of the letters', async () => {
      const page = await browser.browse('kid', { section: 'movies' })
      expect(page.items.map((item) => item.id)).toEqual(['m-birch', 'm-cedar', 'm-dune'])
      expect(page.sectionTotal).toBe(3)
      expect(page.facets.genres).toEqual([
        { value: 'Comedy', count: 1 },
        { value: 'Drama', count: 1 },
      ])
      expect(page.facets.decades).toEqual([{ value: 2010, count: 2 }])
      expect(page.letters.map((entry) => entry.letter)).toEqual(['B', 'C', 'S'])
    })

    it('a chosen value the section never holds is not listed, so the app can drop it', async () => {
      const page = await browser.browse('ann', {
        section: 'movies',
        filters: { genres: ['Unheard'], decades: [1700] },
      })
      expect(page.total).toBe(0)
      expect(page.facets.genres.map((entry) => entry.value)).not.toContain('Unheard')
      expect(page.facets.decades.map((entry) => entry.value)).not.toContain(1700)
    })

    it('a chosen genre this person may not see any title of is not listed either', async () => {
      const all = await browser.browse('ann', { section: 'movies' })
      const own = all.facets.genres.map((entry) => entry.value)
      const kid = await browser.browse('kid', { section: 'movies', filters: { genres: own } })
      const seen = (await browser.browse('kid', { section: 'movies' })).facets.genres
      expect(kid.facets.genres.map((entry) => entry.value).toSorted()).toEqual(
        seen.map((entry) => entry.value).toSorted(),
      )
    })

    it('is out of search: its title, its episodes and the people only it credits', async () => {
      const seen = await browser.search('ann', 'castle', undefined, undefined)
      expect(seen.titles.items.map((item) => item.id)).toEqual(['m-dune'])
      expect(seen.episodes.items.map((item) => item.id)).toEqual(['e-q1', 'e-h1'])
      const hidden = await browser.search('kid', 'castle', undefined, undefined)
      expect(hidden.episodes.items.map((item) => item.id)).toEqual(['e-q1'])
      expect(hidden.episodes.total).toBe(1)
      // Nora directed only the hidden film; Élodie is still credited in one the kid sees.
      expect((await browser.search('kid', 'nora', undefined, undefined)).people.total).toBe(0)
      const elodie = await browser.search('kid', 'elodie', undefined, undefined)
      expect(elodie.people.items).toEqual([
        { id: 1, name: 'Élodie Marchetti', photoPath: null, titleCount: 1 },
      ])
    })

    it('follows a block written after the list was read', async () => {
      expect((await browser.browse('ann', { section: 'movies' })).total).toBe(4)
      await store.setItemBlocks('m-cedar', ['ann'])
      expect((await browser.browse('ann', { section: 'movies' })).total).toBe(3)
    })
  })

  describe('search', () => {
    it('ignores case and accents, and answers in groups with how many matched', async () => {
      const found = await browser.search('ann', 'ELODIE', undefined, undefined)
      expect(found.titles).toEqual({ items: [], total: 0 })
      expect(found.people.items).toEqual([
        {
          id: 1,
          name: 'Élodie Marchetti',
          photoPath: '/addon/media-library/img/m-amber/person-1',
          titleCount: 2,
        },
      ])
    })

    it('a match at the start of a word comes before one inside a word', async () => {
      await seed([
        movie('m-in', 'Barcarole'),
        movie('m-word', 'Open Car Night'),
        movie('m-start', 'Carbon'),
      ])
      const found = await browser.search('ann', 'car', undefined, undefined)
      expect(found.titles.items.map((item) => item.id)).toEqual(['m-start', 'm-word', 'm-in'])
    })

    it('finds a title by its translated name and an episode with its series', async () => {
      const italian = await browser.search('ann', 'betulle', undefined, 'it')
      expect(italian.titles.items.map((item) => item.title)).toEqual(['Zona di betulle'])
      const found = await browser.search('ann', 'low tide', undefined, undefined)
      expect(found.episodes.items).toMatchObject([
        { id: 'e-h2', seriesId: 's-harbor', seriesTitle: 'Harbor Lights' },
      ])
    })

    it('bounds each group and still says how many matched', async () => {
      await seed(Array.from({ length: 30 }, (_, n) => movie(`m-f${n}`, `Fable ${n}`)))
      const found = await browser.search('ann', 'fable', 5, undefined)
      expect(found.titles.items.length).toBe(5)
      expect(found.titles.total).toBe(30)
    })

    it('treats what is typed as text: wildcard and quote characters match only themselves', async () => {
      await seed([movie('m-pct', '100% Wool')])
      expect((await browser.search('ann', '%', undefined, undefined)).titles.total).toBe(1)
      expect((await browser.search('ann', '_', undefined, undefined)).titles.total).toBe(0)
      expect((await browser.search('ann', `' OR 1=1 --`, undefined, undefined)).titles.total).toBe(
        0,
      )
    })

    it("a person opens the list of their titles, with the caller's filters", async () => {
      const page = await browser.browse('ann', { section: 'titles', filters: { personId: 2 } })
      expect(page.items.map((item) => item.id)).toEqual(['m-amber', 's-harbor'])
      expect(page.sectionTotal).toBe(2)
      expect(page.person).toEqual({ id: 2, name: 'Sam Ortega', photoPath: null })
      expect(
        (await browser.browse('ann', { section: 'titles', filters: { personId: 999 } })).person,
      ).toBeNull()
    })
  })

  describe('the index in memory', () => {
    /** The real door, with reads of items counted and, on demand, failing. */
    const watched = (): { db: LibraryDb; reads: () => number; fail: (on: boolean) => void } => {
      let reads = 0
      let failing = false
      return {
        db: {
          ...real.db,
          query: async (collection, filter, columns) => {
            if (collection === ITEMS && columns !== undefined) {
              reads += 1
              if (failing) throw new Error('store unreachable')
            }
            return real.db.query(collection, filter, columns)
          },
        },
        reads: () => reads,
        fail: (on) => {
          failing = on
        },
      }
    }

    it('is read once: later lists, and callers arriving together, share it', async () => {
      const door = watched()
      const shared = new LibraryBrowser(new LibraryStore(door.db, logger, () => 'en'))
      await Promise.all([
        shared.browse('ann', { section: 'movies' }),
        shared.browse('bob', { section: 'series' }),
        shared.search('ann', 'castle', undefined, undefined),
      ])
      const afterFirst = door.reads()
      // Two walks (titles, then what is under them), each one page here.
      expect(afterFirst).toBe(2)
      await shared.browse('ann', { section: 'movies', sort: { by: 'year', direction: 'asc' } })
      expect(door.reads()).toBe(afterFirst)
    })

    it('a write that lands during a build: that build serves its caller and is never kept over a newer one', async () => {
      // The first read of items answers only when released, with what it read BEFORE the write.
      let release: () => void = () => undefined
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      let reads = 0
      const door: LibraryDb = {
        ...real.db,
        query: async (collection, filter, columns) => {
          const rows = await real.db.query(collection, filter, columns)
          if (collection === ITEMS && columns !== undefined) {
            reads += 1
            if (reads === 1) await released
          }
          return rows
        },
      }
      const shared = new LibraryBrowser(new LibraryStore(door, logger, () => 'en'))
      const early = shared.browse('ann', { section: 'movies' })
      await vi.waitFor(() => expect(reads).toBe(1))
      await seed([movie('m-late', 'Late Arrival')])
      // A caller that arrives after the write does not wait for the old build, and sees the row.
      expect((await shared.browse('ann', { section: 'movies' })).total).toBe(5)
      release()
      expect((await early).total).toBe(4)
      const settled = reads
      expect((await shared.browse('ann', { section: 'movies' })).total).toBe(5)
      expect(reads).toBe(settled)
    })

    it('a library longer than one page of the walk is read whole', async () => {
      const many = Array.from({ length: READ_ALL_PAGE * 2 + 7 }, (_, n) =>
        movie(`m-bulk-${String(n).padStart(5, '0')}`, `Bulk ${n}`),
      )
      for (let from = 0; from < many.length; from += 500) await seed(many.slice(from, from + 500))
      const page = await browser.browse('ann', { section: 'movies', limit: 1 })
      expect(page.sectionTotal).toBe(many.length + 4)
      const found = await browser.search('ann', 'bulk', 1, undefined)
      expect(found.titles.total).toBe(many.length)
    })

    it('a library that cannot be read is an error, never an empty library, and is read again', async () => {
      const door = watched()
      const shared = new LibraryBrowser(new LibraryStore(door.db, logger, () => 'en'))
      door.fail(true)
      await expect(shared.browse('ann', { section: 'movies' })).rejects.toThrow('store unreachable')
      await expect(shared.search('ann', 'castle', undefined, undefined)).rejects.toThrow(
        'store unreachable',
      )
      door.fail(false)
      expect((await shared.browse('ann', { section: 'movies' })).total).toBe(4)
    })
  })

  describe('follows every writer of items', () => {
    it('a scan that adds and a scan that prunes', async () => {
      expect((await browser.browse('ann', { section: 'series' })).total).toBe(2)
      await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
      const afterScan = await browser.browse('ann', { section: 'movies' })
      expect(afterScan.items.map((item) => item.title)).toContain('Gamma')
      expect((await browser.browse('ann', { section: 'series' })).total).toBe(4)
      // The movie source now answers another movie: the one it no longer lists is pruned.
      const other = [
        {
          id: 8,
          title: 'Delta',
          year: 2020,
          tmdbId: 88,
          imdbId: 'tt88',
          added: '2024-04-01T00:00:00Z',
          images: [],
          movieFile: null,
        },
      ]
      await scanLibrary(scanRig(real.db, logger, arrAnswers({ movies: other })).deps, ARR_SOURCES)
      const afterPrune = await browser.browse('ann', { section: 'movies' })
      expect(afterPrune.items.map((item) => item.title)).not.toContain('Gamma')
    })

    it('the backfill of "recently added" at start', async () => {
      await seed([{ ...episode('e-q2', 's-quay', 2, 'Second'), addedAt: 50_000 }])
      const sort = { by: 'added', direction: 'desc' } as const
      const before = await browser.browse('ann', { section: 'series', sort })
      expect(before.items.map((item) => item.id)).toEqual(['s-harbor', 's-quay'])
      await store.init()
      const after = await browser.browse('ann', { section: 'series', sort })
      expect(after.items.map((item) => item.id)).toEqual(['s-quay', 's-harbor'])
    })
  })
})
