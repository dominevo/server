import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CapCaller, MediaAgeStep, MediaBrowseFilters, StreamingTitle } from '@dominevo/types'
import { createAudienceProvider } from '../audience-provider.js'
import { ACCESS_MAX_AGE_MS } from '../block-set.js'
import type { LibraryDb } from '../db.js'
import { FollowService } from '../follow-service.js'
import { idleCollections } from './collection-world.js'
import type { ItemDetails } from '../item-details.js'
import { LibraryBrowser } from '../library-browser.js'
import { LibraryStore } from '../library-store.js'
import { type CatalogueProvider, createMediaLibraryProvider } from '../provider.js'
import { AGE_LIMITS, BLOCKS, FILES, ITEMS, type ItemRow } from '../rows.js'
import { createSubtitleService, OnlineSubtitleStore } from '../online-subtitles.js'
import { ScanController } from '../scan-controller.js'
import { StreamingSearch } from '../streaming.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingAudit, recordingLogger, type RealDb } from './helpers.js'
import { asDb, itemRow } from './plex-fixtures.js'

/** A person with an age limit, through the provider: the same rows, whichever way they are asked for. */

const PHOTO = 'https://image.tmdb.org/t/p/w185/face.jpg'
const KID: CapCaller = { userId: 'kid', isAdmin: false }
const ANN: CapCaller = { userId: 'ann', isAdmin: false }
const ROOT: CapCaller = { userId: 'root', isAdmin: true }

const rated = (certification: string | null, over: Partial<ItemDetails> = {}): ItemDetails => ({
  genres: { en: ['Drama'] },
  runtimeMinutes: null,
  certification,
  certificationCountry: 'US',
  creators: [],
  directors: [],
  writers: [],
  cast: [],
  guestStars: [],
  ...over,
})
const actor = (id: number, name: string) => ({ id, name, photo: PHOTO, character: null, order: 0 })

const movie = (id: string, title: string, over: Partial<ItemRow>): ItemRow =>
  itemRow({ id, kind: 'movie', title, filePath: `/m/${id}.mkv`, ...over })
const episode = (id: string, parentId: string, number: number, over: Partial<ItemRow> = {}) =>
  itemRow({
    id,
    kind: 'episode',
    title: `Lantern ${id}`,
    parentId,
    seasonNumber: 1,
    episodeNumber: number,
    topLevel: false,
    filePath: `/m/${id}.mkv`,
    ...over,
  })

const LIBRARY: readonly ItemRow[] = [
  movie('m-all', 'Lantern Garden', { year: 2001, recentAt: 10, details: rated('G') }),
  movie('m-ten', 'Lantern Pond', { recentAt: 20, details: rated('PG') }),
  movie('m-adult', 'Lantern Night', {
    recentAt: 90,
    details: rated('R', { cast: [actor(1, 'Lantern Smith')] }),
  }),
  movie('m-none', 'Lantern Home', { recentAt: 80, details: rated(null) }),
  movie('m-odd', 'Lantern Odd', { recentAt: 70, details: rated('ZZ-9') }),
  itemRow({
    id: 's-kid',
    kind: 'series',
    title: 'Lantern Lane',
    recentAt: 30,
    details: rated('TV-G'),
  }),
  episode('e-k1', 's-kid', 1),
  // Its own rating, above its series'.
  episode('e-k2', 's-kid', 2, { details: rated('TV-MA') }),
  episode('e-k3', 's-kid', 3),
  itemRow({
    id: 's-adult',
    kind: 'series',
    title: 'Lantern Row',
    recentAt: 95,
    details: rated('TV-MA'),
  }),
  episode('e-a1', 's-adult', 1),
  episode('e-a2', 's-adult', 2, { details: rated('TV-Y') }),
]
/** What has no rating of any kind: home videos, an album, a series nobody rated. */
const UNRATED: readonly ItemRow[] = [
  itemRow({ id: 'v-home', kind: 'video', title: 'Lantern Party', filePath: '/m/v-home.mkv' }),
  itemRow({ id: 'a-trips', kind: 'album', title: 'Lantern Trips' }),
  itemRow({
    id: 'v-trip',
    kind: 'video',
    title: 'Lantern Trip',
    parentId: 'a-trips',
    topLevel: false,
    filePath: '/m/v-trip.mkv',
  }),
  itemRow({ id: 's-none', kind: 'series', title: 'Lantern Shed' }),
  episode('e-n1', 's-none', 1),
  episode('e-n2', 's-none', 2),
]
const SEEN_BY_KID = ['m-all', 'm-ten', 's-kid']

const ids = (rows: readonly { readonly id: string }[]): string[] =>
  rows.map((row) => row.id).toSorted()

describe('an age limit holds wherever the library is read', () => {
  let real: RealDb
  let store: LibraryStore
  let provider: CatalogueProvider
  let follows: FollowService
  let broken: boolean
  let elsewhere: number
  /** Requests the online subtitle service got. */
  let asked: string[]
  const clock = { now: 1_000 }
  const logger = recordingLogger()
  const audit = recordingAudit()

  const limit = (userId: string, maxAge: MediaAgeStep | null) =>
    provider.setAgeLimit({ userId, maxAge, caller: ROOT })

  const showUnrated = (userId: string, on: boolean) =>
    provider.setAgeLimit({ userId, showUnrated: on, caller: ROOT })

  const seed = async (rows: readonly ItemRow[]): Promise<void> => {
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      rows.map((row) => asDb({ translations: null, details: null, recentAt: null, ...row })),
    )
    await real.db.upsertMany(
      FILES,
      ['path'],
      rows.flatMap((row) =>
        row.filePath === null
          ? []
          : [
              {
                path: row.filePath,
                sizeBytes: 10,
                mtimeMs: 1,
                probedAt: 1,
                probeError: null,
                container: 'mkv',
                durationMs: 1_000,
                streams: [],
                chapters: [],
                probeOk: true,
              },
            ],
      ),
    )
  }

  beforeEach(async () => {
    real = await openRealDb()
    logger.lines.length = 0
    audit.events.length = 0
    broken = false
    elsewhere = 0
    asked = []
    const db: LibraryDb = {
      ...real.db,
      query: async (collection, filter, columns) => {
        if (collection === AGE_LIMITS && broken) throw new Error('store unreachable')
        return real.db.query(collection, filter, columns)
      },
    }
    store = new LibraryStore(
      db,
      logger,
      () => 'en',
      () => clock.now,
    )
    await store.init()
    await seed(LIBRARY)
    const refused = async (): Promise<never> => {
      throw new Error('not used here')
    }
    const streaming = new StreamingSearch({
      config: refused,
      client: () => {
        throw new Error('not used here')
      },
      library: refused,
      defaultLanguage: () => 'en',
      logger,
      now: () => 1,
    })
    streaming.search = async (): Promise<StreamingTitle[]> => {
      elsewhere += 1
      return []
    }
    follows = new FollowService({
      db,
      logger,
      now: () => 1,
      tmdb: refused,
      seriesRoots: refused,
      movieRoots: refused,
      tmdbClient: refused,
      libraryRoots: refused,
      rescan: () => false,
    })
    provider = createMediaLibraryProvider(
      store,
      new ScanController(scanRig(db, logger).deps, async () => ARR_SOURCES, logger),
      streaming,
      createSubtitleService({
        lookup: (userId, itemId) => store.subtitleLookup(userId, itemId),
        client: {
          search: async () => {
            asked.push('search')
            return []
          },
          download: async () => {
            asked.push('download')
            return { content: '1\n00:00:01,000 --> 00:00:02,000\nhello\n' }
          },
          quota: () => null,
          accountState: async () => 'none',
        },
        store: new OnlineSubtitleStore(join(real.dir, 'subtitles')),
        configured: true,
        logger,
        hash: async () => null,
      }),
      follows,
      idleCollections(follows),
      { secret: async () => 's', now: () => 1 },
      async () => [
        { id: 'root', username: 'Root' },
        { id: 'kid', username: 'Kid' },
        { id: 'ann', username: 'Ann' },
      ],
      audit,
      new LibraryBrowser(store),
    )
    await limit('kid', 12)
  })
  afterEach(() => real.close())

  it('who may be told about a title is the same rule (planning#1589)', async () => {
    const audience = createAudienceProvider({ store, follows, logger })
    const ask = async (
      asked: readonly string[],
      callerAddonId = 'pipeline-analytics',
    ): Promise<readonly string[]> =>
      (
        await audience.whoMaySee(
          Object.assign({ ids: [...asked], userIds: ['kid', 'ann', 'root'] }, { callerAddonId }),
        )
      ).userIds
    await limit('kid', 12)
    expect(await ask(['m-ten'])).toEqual(['kid', 'ann', 'root'])
    expect(await ask(['m-adult'])).toEqual(['ann', 'root'])
    // One title out of reach is enough.
    expect(await ask(['m-ten', 'm-adult'])).toEqual(['ann', 'root'])
    // An episode: its own rating, else its series'.
    expect(await ask(['s-kid', 'e-k1'])).toEqual(['kid', 'ann', 'root'])
    expect(await ask(['s-kid', 'e-k2'])).toEqual(['ann', 'root'])
    expect(await ask(['e-a1'])).toEqual(['ann', 'root'])
    // An administrator with a limit has it here too.
    await limit('root', 12)
    expect(await ask(['m-adult'])).toEqual(['ann'])
    // A title hidden by hand, from its episodes too.
    await real.db.upsertMany(
      BLOCKS,
      ['userId', 'itemId'],
      [{ userId: 'ann', itemId: 's-kid', blockedAt: 1 }],
    )
    expect(await ask(['e-k1'])).toEqual(['kid', 'root'])
    // One person whose rule cannot be read does not silence the others.
    await real.db.upsertMany(
      BLOCKS,
      ['userId', 'itemId'],
      [{ userId: 'root', itemId: '[]', blockedAt: 1 }],
    )
    expect(await ask(['e-k1'])).toEqual(['kid'])
    expect(await ask(['m-all', 'not-held'])).toEqual([])
    await expect(ask(['m-all'], 'another-addon')).rejects.toThrow(/notification centre/)
    broken = true
    clock.now += ACCESS_MAX_AGE_MS + 1
    await expect(ask(['m-all'])).rejects.toThrow()
  })

  it('who could not be judged is named apart from who may not see, and a change is told', async () => {
    const people = ['kid', 'ann', 'root']
    const before = store.accessVersion()
    await real.db.upsertMany(
      BLOCKS,
      ['userId', 'itemId'],
      [{ userId: 'root', itemId: '[]', blockedAt: 1 }],
    )
    const hidden = store.accessVersion()
    expect(hidden).not.toBe(before)
    expect(await store.audienceOf(['m-adult'], people)).toMatchObject({
      seen: ['ann'],
      unread: ['root'],
    })
    await limit('ann', 12)
    expect(store.accessVersion()).not.toBe(hidden)
    expect((await store.audienceOf(['m-adult'], people)).seen).toEqual([])
  })

  it('the lists of a kind, and the browsed ones with their counts', async () => {
    expect(ids((await provider.listMovies({ caller: KID })).items)).toEqual(['m-all', 'm-ten'])
    expect((await provider.listSeries({ caller: KID })).total).toBe(1)
    const page = await provider.browse({ section: 'titles', caller: KID })
    expect(ids(page.items)).toEqual(SEEN_BY_KID)
    expect([page.total, page.sectionTotal]).toEqual([3, 3])
    expect(page.facets.genres).toEqual([{ value: 'Drama', count: 3 }])
    expect((await provider.browse({ section: 'titles', caller: ANN })).total).toBe(7)
  })

  it('search: titles, people credited only in what is above it, and episodes', async () => {
    const found = await provider.searchLibrary({ query: 'lantern', limit: 60, caller: KID })
    expect(ids(found.titles.items)).toEqual(SEEN_BY_KID)
    expect(found.people.total).toBe(0)
    expect(ids(found.episodes.items)).toEqual(['e-a2', 'e-k1', 'e-k3'])
    // The series of e-a2 is not theirs to see, its name included.
    expect(found.episodes.items.find((hit) => hit.id === 'e-a2')?.seriesTitle).toBeNull()
    expect(ids(await provider.search({ query: 'lantern', caller: KID }))).toEqual(SEEN_BY_KID)
    const all = await provider.searchLibrary({ query: 'lantern', limit: 60, caller: ANN })
    expect([all.titles.total, all.people.total, all.episodes.total]).toEqual([7, 1, 5])
  })

  it('an episode follows its series unless it has a rating of its own', async () => {
    const listed = await provider.listEpisodes({ seriesId: 's-kid', seasonNumber: 1, caller: KID })
    expect(ids(listed)).toEqual(['e-k1', 'e-k3'])
    expect((await provider.listSeasons({ seriesId: 's-kid', caller: KID }))[0]?.episodeCount).toBe(
      2,
    )
    expect(await provider.getItem({ itemId: 'e-a1', caller: KID })).toBeNull()
    expect((await provider.getItem({ itemId: 'e-a2', caller: KID }))?.id).toBe('e-a2')
  })

  it('one title, its file and its links', async () => {
    for (const itemId of ['m-adult', 'm-none', 'e-k2', 's-adult']) {
      expect(await provider.getItem({ itemId, caller: KID }), itemId).toBeNull()
      expect(await provider.getItemDetails({ itemId, caller: KID }), itemId).toBeNull()
      expect(await provider.getPlaybackLinks({ itemId, caller: KID }), itemId).toBeNull()
      expect(await store.playableFile('kid', itemId), itemId).toBeNull()
      expect(await store.imageSource('kid', itemId, 'poster'), itemId).toEqual([])
    }
    expect(await provider.getPlaybackLinks({ itemId: 'm-ten', caller: KID })).not.toBeNull()
    expect(await store.becameHidden('kid', 'm-adult')).toBe(true)
    expect(await store.becameHidden('kid', 'm-ten')).toBe(false)
  })

  it('the shelves of the home and the watchlist', async () => {
    const recent = await provider.listRecentlyAdded({ limit: 2, caller: KID })
    expect(recent.map((entry) => entry.id)).toEqual(['s-kid', 'm-ten'])
    for (const itemId of ['m-adult', 'm-all']) await store.setWatchlisted('ann', itemId, true)
    await limit('ann', 12)
    expect(ids((await provider.listWatchlist({ caller: ANN })).items)).toEqual(['m-all'])
  })

  it('continue watching, and the next episode passes over one above the limit', async () => {
    const at = { positionMs: 400, durationMs: 1_000, updatedAt: 5 }
    await provider.setProgress({ itemId: 'm-adult', ...at, caller: ANN })
    await provider.setProgress({ itemId: 'e-k1', ...at, positionMs: 990, caller: ANN })
    expect((await provider.listContinue({ caller: ANN })).map((e) => e.item.id).toSorted()).toEqual(
      ['e-k2', 'm-adult'],
    )
    await limit('ann', 12)
    expect((await provider.listContinue({ caller: ANN })).map((e) => e.item.id)).toEqual(['e-k3'])
    await expect(provider.setProgress({ itemId: 'm-adult', ...at, caller: ANN })).rejects.toThrow(
      'unknown item',
    )
  })

  it('a title nobody rated, or rated in a way not known, is not shown under a limit', async () => {
    await limit('kid', 18)
    const page = await provider.browse({ section: 'movies', caller: KID })
    expect(ids(page.items)).toEqual(['m-adult', 'm-all', 'm-ten'])
    await provider.browse({ section: 'movies', caller: ANN })
    await provider.listMovies({ caller: KID })
    const named = logger.lines.filter((line) => line.message.includes('age rating not known'))
    expect(named).toHaveLength(1)
  })

  it('titles outside the library are not offered to a person with a limit', async () => {
    expect(await provider.searchElsewhere({ query: 'x', caller: KID })).toEqual([])
    expect(elsewhere).toBe(0)
    await provider.searchElsewhere({ query: 'x', caller: ANN })
    expect(elsewhere).toBe(1)
  })

  it('a limit that cannot be read serves nothing, and is never "no limit"', async () => {
    broken = true
    clock.now += ACCESS_MAX_AGE_MS
    await expect(provider.listMovies({ caller: ANN })).rejects.toThrow('store unreachable')
    await expect(provider.browse({ section: 'movies', caller: ANN })).rejects.toThrow()
    await expect(provider.getAgeLimit({ caller: ANN })).rejects.toThrow()
    await expect(store.ruleFor('ann')).rejects.toThrow()
  })

  it('a stored limit that is no limit stops that person alone, until it is set again', async () => {
    await real.db.upsertMany(
      AGE_LIMITS,
      ['userId'],
      [{ userId: 'kid', maxAge: 13, showUnrated: false, setAt: 1 }],
    )
    await expect(provider.listMovies({ caller: KID })).rejects.toThrow('age-limit-unreadable')
    expect((await provider.listMovies({ caller: ANN })).total).toBe(5)
    const kid = (await provider.listAgeLimits({})).people.find((person) => person.userId === 'kid')
    expect(kid).toEqual({
      userId: 'kid',
      username: 'Kid',
      maxAge: null,
      showUnrated: false,
      unreadable: true,
      sees: null,
    })
    // The switch alone would leave them with a limit nobody can name.
    await expect(showUnrated('kid', true)).rejects.toThrow('age-limit-unreadable')
    expect(await limit('kid', 0)).toMatchObject({ maxAge: 0, unreadable: false })
  })

  it('the administrator sees who has which limit and how much is left; lifting it brings all back', async () => {
    expect(await provider.listAgeLimits({})).toEqual({
      people: [
        {
          userId: 'ann',
          username: 'Ann',
          maxAge: null,
          showUnrated: false,
          unreadable: false,
          sees: { movies: 5, series: 2 },
        },
        {
          userId: 'kid',
          username: 'Kid',
          maxAge: 12,
          showUnrated: false,
          unreadable: false,
          sees: { movies: 2, series: 1 },
        },
        {
          userId: 'root',
          username: 'Root',
          maxAge: null,
          showUnrated: false,
          unreadable: false,
          sees: { movies: 5, series: 2 },
        },
      ],
      unrated: { movies: 2, series: 0 },
    })
    expect(await provider.getAgeLimit({ caller: KID })).toEqual({ maxAge: 12, showUnrated: false })
    expect(await limit('kid', 0)).toMatchObject({ maxAge: 0, sees: { movies: 1, series: 1 } })
    expect(await limit('kid', null)).toMatchObject({ maxAge: null, sees: { movies: 5, series: 2 } })
    expect(await provider.getAgeLimit({ caller: KID })).toEqual({
      maxAge: null,
      showUnrated: false,
    })
  })

  it('a limit for nobody is refused; each change is in the audit log with who made it', async () => {
    await expect(limit('ghost', 12)).rejects.toThrow('unknown-user')
    expect(await real.db.count(AGE_LIMITS)).toBe(1)
    expect(audit.events).toMatchObject([
      {
        action: 'age-limit',
        actorUserId: 'root',
        subject: { kind: 'user', id: 'kid' },
        detail: { maxAge: 12 },
        outcome: 'ok',
      },
      { action: 'age-limit', subject: { kind: 'user', id: 'ghost' }, outcome: 'failed' },
    ])
  })

  it('a limit that was written stands, in the answer and in the audit log, when the count fails', async () => {
    const count = vi.spyOn(LibraryBrowser.prototype, 'titlesFor')
    count.mockRejectedValueOnce(new Error('store unreachable'))
    expect(await limit('ann', 14)).toEqual({
      userId: 'ann',
      username: 'Ann',
      maxAge: 14,
      showUnrated: false,
      unreadable: false,
      sees: null,
    })
    expect(audit.events.at(-1)).toMatchObject({ subject: { id: 'ann' }, outcome: 'ok' })
    count.mockRestore()
    expect(await provider.getAgeLimit({ caller: ANN })).toMatchObject({ maxAge: 14 })
  })

  it('an episode whose series is not in the library is found by nobody', async () => {
    await seed([episode('e-lost', 's-gone', 1, { title: 'Lantern Lost', details: rated('TV-G') })])
    for (const caller of [ANN, KID]) {
      const found = await provider.searchLibrary({ query: 'lantern', limit: 60, caller })
      expect(ids(found.episodes.items)).not.toContain('e-lost')
    }
  })

  /** A hidden-title row as something else left it in the store, which hands `[]` back as a list. */
  const storeBlock = (userId: string, itemId: string, blockedAt: number | string = 1) =>
    real.db.upsertMany(BLOCKS, ['userId', 'itemId'], [{ userId, itemId, blockedAt }])
  const errors = () => logger.lines.filter((line) => line.level === 'error')

  it('a hidden title whose person cannot be read is hidden from everybody, and nothing else is', async () => {
    await storeBlock('[]', 's-kid')
    for (const caller of [ANN, ROOT]) {
      expect(ids((await provider.listSeries({ caller })).items)).toEqual(['s-adult'])
      expect((await provider.listMovies({ caller })).total).toBe(5)
      const found = await provider.searchLibrary({ query: 'lantern', limit: 60, caller })
      expect(ids(found.titles.items)).toContain('s-adult')
      expect(ids(found.titles.items)).not.toContain('s-kid')
      expect(ids(found.episodes.items)).toEqual(['e-a1', 'e-a2'])
      expect(await provider.getItem({ itemId: 's-kid', caller })).toBeNull()
      expect(await provider.getItem({ itemId: 'e-k1', caller })).toBeNull()
      expect(await provider.getItem({ itemId: 'm-all', caller })).not.toBeNull()
    }
    expect(errors()[0]).toMatchObject({
      message: expect.stringContaining('hidden from everybody'),
      tags: { itemId: 's-kid' },
    })
    // Beside what is hidden from one person by name.
    await store.setItemBlocks('m-all', ['ann'])
    expect((await provider.listMovies({ caller: ANN })).total).toBe(4)
    expect(await provider.getItem({ itemId: 's-kid', caller: ANN })).toBeNull()
  })

  it('a row that does not say which title it hides refuses its person alone, until their limit is saved', async () => {
    await storeBlock('ann', '[ ]')
    await storeBlock('kid', '{}')
    await store.setItemBlocks('m-all', ['ann'])
    await expect(provider.listMovies({ caller: ANN })).rejects.toThrow('blocks-unreadable')
    expect((await provider.listMovies({ caller: ROOT })).total).toBe(5)
    const people = (await provider.listAgeLimits({})).people
    expect(people.map((person) => person.sees === null)).toEqual([true, true, false])

    // The limit is stored even when the removal fails, and the answer says nothing is seen yet.
    const removal = vi
      .spyOn(store, 'clearUnreadableBlocks')
      .mockRejectedValueOnce(new Error('down'))
    expect(await limit('ann', null)).toMatchObject({ maxAge: null, sees: null })
    removal.mockRestore()

    expect((await limit('ann', null)).sees).toEqual({ movies: 4, series: 2 })
    // What could be read stays hidden, and somebody else's row is theirs to repair.
    expect(ids((await provider.listMovies({ caller: ANN })).items)).not.toContain('m-all')
    await expect(provider.listMovies({ caller: KID })).rejects.toThrow('blocks-unreadable')
  })

  it('a row that names neither a person nor a title is skipped and logged', async () => {
    await storeBlock('[]', '{}')
    for (const caller of [ANN, ROOT]) expect((await provider.listMovies({ caller })).total).toBe(5)
    expect(errors()).toHaveLength(1)
  })

  it('a row whose time cannot be read still hides its title', async () => {
    await storeBlock('ann', 'm-all', 'x')
    expect(ids((await provider.listMovies({ caller: ANN })).items)).not.toContain('m-all')
  })

  it('subtitles are not searched nor fetched for a title a person may not see', async () => {
    for (const itemId of ['m-adult', 'm-none', 'e-a1', 'no-such-title']) {
      const search = provider.searchSubtitles({ itemId, language: 'en', caller: KID })
      await expect(search, itemId).rejects.toMatchObject({ code: 'not-found' })
      const fetch = provider.fetchSubtitle({ itemId, fileId: 1, caller: KID })
      await expect(fetch, itemId).rejects.toMatchObject({ code: 'not-found' })
    }
    expect(asked).toEqual([])
    await provider.searchSubtitles({ itemId: 'm-ten', language: 'en', caller: KID })
    await provider.searchSubtitles({ itemId: 'm-adult', language: 'en', caller: ANN })
    await provider.fetchSubtitle({ itemId: 'm-ten', fileId: 1, caller: KID })
    expect(asked).toEqual(['search', 'search', 'download'])
    // Nobody in particular: the system's own call, which carries no person.
    expect(await store.subtitleLookup(null, 'm-adult')).not.toBeNull()
  })

  describe('the switch that shows what has no rating, under a limit', () => {
    beforeEach(() => seed(UNRATED))

    /** Everything the switch decides, in each way it can be asked for. */
    const seenBy = async (caller: CapCaller) => {
      const found = await provider.searchLibrary({ query: 'lantern', limit: 60, caller })
      return {
        movies: ids((await provider.listMovies({ caller })).items),
        videos: ids((await provider.listVideos({ caller })).items),
        inAlbum: ids(await provider.listAlbumVideos({ albumId: 'a-trips', caller })),
        browsed: (await provider.browse({ section: 'titles', caller })).total,
        found: ids(found.titles.items),
        episodes: ids(found.episodes.items),
        continued: (await provider.listContinue({ caller })).map((entry) => entry.item.id),
      }
    }
    const finishFirstEpisode = () =>
      store.importProgress(
        'kid',
        { itemId: 'e-n1', positionMs: 1_000, durationMs: 1_000, updatedAt: 5, watched: true },
        false,
      )

    it('off, none of it is there', async () => {
      await finishFirstEpisode()
      expect(await seenBy(KID)).toEqual({
        movies: ['m-all', 'm-ten'],
        videos: [],
        inAlbum: [],
        browsed: 3,
        found: SEEN_BY_KID,
        episodes: ['e-a2', 'e-k1', 'e-k3'],
        continued: [],
      })
    })

    it('on, all of it is there, and what is rated above the limit still is not', async () => {
      await finishFirstEpisode()
      await showUnrated('kid', true)
      expect(await seenBy(KID)).toEqual({
        movies: ['m-all', 'm-none', 'm-odd', 'm-ten'],
        videos: ['a-trips', 'v-home'],
        inAlbum: ['v-trip'],
        browsed: 6,
        found: ['a-trips', 'm-all', 'm-none', 'm-odd', 'm-ten', 's-kid', 's-none', 'v-home'],
        episodes: ['e-a2', 'e-k1', 'e-k3', 'e-n1', 'e-n2'],
        continued: ['e-n2'],
      })
    })

    it('one title, its file and its links follow it', async () => {
      const open = async (itemId: string) => [
        (await provider.getItem({ itemId, caller: KID })) !== null,
        (await store.playableFile('kid', itemId)) !== null,
        (await provider.getPlaybackLinks({ itemId, caller: KID })) !== null,
      ]
      const unrated = ['m-none', 'm-odd', 'v-home', 'v-trip', 'e-n1']
      for (const itemId of unrated)
        expect(await open(itemId), itemId).toEqual([false, false, false])
      await showUnrated('kid', true)
      for (const itemId of unrated) expect(await open(itemId), itemId).toEqual([true, true, true])
      for (const itemId of ['m-adult', 'e-a1', 'e-k2'])
        expect(await open(itemId), itemId).toEqual([false, false, false])
      await showUnrated('kid', false)
      expect(await open('m-none')).toEqual([false, false, false])
    })

    it('the counts follow it, and one field never resets the other', async () => {
      expect(await showUnrated('kid', true)).toMatchObject({
        maxAge: 12,
        showUnrated: true,
        sees: { movies: 4, series: 2 },
      })
      expect(await limit('kid', 0)).toMatchObject({
        maxAge: 0,
        showUnrated: true,
        sees: { movies: 3, series: 2 },
      })
      expect(await limit('kid', null)).toMatchObject({ maxAge: null, showUnrated: true })
      expect(await provider.getAgeLimit({ caller: KID })).toEqual({
        maxAge: null,
        showUnrated: true,
      })
      expect(await limit('kid', 12)).toMatchObject({ maxAge: 12, showUnrated: true })
      expect(await showUnrated('kid', false)).toMatchObject({
        maxAge: 12,
        showUnrated: false,
        sees: { movies: 2, series: 1 },
      })
    })

    it('without a limit it changes nothing', async () => {
      const before = await seenBy(ANN)
      expect(await showUnrated('ann', true)).toMatchObject({ maxAge: null, showUnrated: true })
      expect(await seenBy(ANN)).toEqual(before)
    })

    it('two changes made at the same time both stand', async () => {
      await Promise.all([limit('kid', 16), showUnrated('kid', true)])
      expect(await provider.getAgeLimit({ caller: KID })).toEqual({ maxAge: 16, showUnrated: true })
    })

    it('the audit log names the field that was set, and only that one', async () => {
      await showUnrated('kid', true)
      expect(audit.events.map((event) => event.detail)).toEqual([
        { maxAge: 12 },
        { showUnrated: true },
      ])
    })
  })

  describe('the age filter of a browsed list', () => {
    const filtered = (caller: CapCaller, filters: MediaBrowseFilters) =>
      provider.browse({ section: 'titles', filters, caller })

    it('lists each age held with its count, the youngest first; an age not known is in none', async () => {
      const page = await filtered(ANN, {})
      expect(page.facets.ages).toEqual([
        { value: 0, count: 2 },
        { value: 12, count: 1 },
        { value: 18, count: 2 },
      ])
      expect(page.total).toBe(7)
    })

    it('narrows to the chosen ages, whose own counts stay while the other fields follow', async () => {
      const page = await filtered(ANN, { ages: [0, 12] })
      expect(ids(page.items)).toEqual(SEEN_BY_KID)
      expect(page.facets.ages?.map((facet) => facet.count)).toEqual([2, 1, 2])
      expect(page.facets.genres).toEqual([{ value: 'Drama', count: 3 }])
      expect(page.facets.decades).toEqual([{ value: 2000, count: 1 }])
      expect(page.facets.states[0]).toEqual({ value: 'unwatched', count: 3 })
    })

    it('an age emptied by another filter stays, at zero', async () => {
      const page = await filtered(ANN, { decades: [2000] })
      expect(page.facets.ages).toEqual([
        { value: 0, count: 1 },
        { value: 12, count: 0 },
        { value: 18, count: 0 },
      ])
    })

    it('a person with a limit is not even told the ages above it', async () => {
      const page = await filtered(KID, { ages: [18] })
      expect(page.total).toBe(0)
      expect(page.facets.ages?.map((facet) => facet.value)).toEqual([0, 12])
    })
  })
})
