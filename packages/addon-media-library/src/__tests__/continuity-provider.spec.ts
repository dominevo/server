import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CapCaller } from '@dominevo/types'
import { queryAll } from '../db.js'
import { FollowService } from '../follow-service.js'
import { idleCollections } from './collection-world.js'
import type { ItemDetails } from '../item-details.js'
import { LibraryStore } from '../library-store.js'
import { type CatalogueProvider, createMediaLibraryProvider } from '../provider.js'
import { ScanController } from '../scan-controller.js'
import { StreamingSearch } from '../streaming.js'
import { scanLibrary } from '../scanner.js'
import { FOLLOWED, FOLLOWED_EPISODES, ITEMS } from '../rows.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MOVIE = 'arr-movies:m:7'
const SERIES = 'arr-series:s:1'
const VIEWER: CapCaller = { userId: 'viewer-one', isAdmin: false }
const ADMIN: CapCaller = { userId: 'the-admin', isAdmin: true }
const NO_DETAILS: ItemDetails = {
  genres: {},
  runtimeMinutes: null,
  certification: null,
  creators: [],
  directors: [],
  writers: [],
  cast: [],
  guestStars: [],
}
const TABLET = { id: 'tablet-0001', name: 'Living room tablet' }

describe('mediaLibrary continuity through the provider: a person, admins included, has only their own', () => {
  let real: RealDb
  let provider: CatalogueProvider
  let store: LibraryStore
  let hits: readonly { readonly id: number; readonly name: string }[] = []
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, logger)
    await store.init()
    const rig = scanRig(real.db, logger)
    await scanLibrary(rig.deps, ARR_SOURCES)
    const refused = async (): Promise<never> => {
      throw new Error('not used here')
    }
    const follows = new FollowService({
      db: real.db,
      logger,
      now: () => 1,
      tmdb: refused,
      seriesRoots: refused,
      movieRoots: refused,
      tmdbClient: async () => ({
        language: 'en-US',
        call: async () => ({ results: hits }),
        withLanguage: () => {
          throw new Error('not used here')
        },
      }),
      libraryRoots: refused,
      rescan: () => false,
    })
    provider = createMediaLibraryProvider(
      store,
      new ScanController(rig.deps, async () => ARR_SOURCES, logger),
      new StreamingSearch({
        config: refused,
        client: () => {
          throw new Error('not used here')
        },
        library: refused,
        defaultLanguage: () => 'en',
        logger,
        now: () => 1,
      }),
      { search: refused, fetch: refused, quota: refused },
      follows,
      idleCollections(follows),
      { secret: async () => 's', now: () => 1 },
      refused,
    )
  })
  afterEach(() => real.close())

  it("an administrator reads their own preferences, not the viewer's, and cannot write the viewer's", async () => {
    await provider.setPlaybackPrefs({ values: { audioLanguage: 'it' }, caller: VIEWER })
    expect((await provider.getPlaybackPrefs({ caller: ADMIN })).audioLanguage).toBeNull()
    await provider.setPlaybackPrefs({ values: { audioLanguage: 'en' }, caller: ADMIN })
    expect((await provider.getPlaybackPrefs({ caller: VIEWER })).audioLanguage).toBe('it')
  })

  it('a hand-over through the provider keeps what the hub already holds', async () => {
    await provider.setPlaybackPrefs({ values: { audioLanguage: 'it' }, caller: VIEWER })
    const after = await provider.setPlaybackPrefs({
      values: { audioLanguage: 'en', introSkip: 'auto' },
      onlyUnset: true,
      caller: VIEWER,
    })
    expect(after).toMatchObject({ audioLanguage: 'it', introSkip: 'auto' })
  })

  it("the device of the viewer's position and their removal from continue watching stay theirs", async () => {
    const write = { itemId: MOVIE, positionMs: 60_000, durationMs: 6_000_000 }
    await provider.setProgress({ ...write, updatedAt: 10, device: TABLET, caller: VIEWER })
    await provider.setProgress({ ...write, updatedAt: 10, caller: ADMIN })
    expect((await provider.getProgress({ itemId: MOVIE, caller: VIEWER }))?.device).toEqual(TABLET)
    expect((await provider.getProgress({ itemId: MOVIE, caller: ADMIN }))?.device).toBeNull()
    expect(await provider.dismissContinue({ itemId: MOVIE, caller: ADMIN })).toEqual({
      dismissed: true,
    })
    expect((await provider.listContinue({ caller: ADMIN })).map((e) => e.item.id)).toEqual([])
    expect((await provider.listContinue({ caller: VIEWER })).map((e) => e.item.id)).toEqual([MOVIE])
  })
  it("a user id written into the input, at any depth, never moves a write to that user's rows", async () => {
    await provider.setPlaybackPrefs({ values: { audioLanguage: 'it' }, caller: VIEWER })
    await provider.setSeriesLanguage({ seriesId: SERIES, audioLanguage: 'it', caller: VIEWER })
    const prefs = {
      values: { audioLanguage: 'en', userId: VIEWER.userId },
      userId: VIEWER.userId,
      caller: ADMIN,
    }
    const language = {
      seriesId: SERIES,
      audioLanguage: 'en',
      userId: VIEWER.userId,
      caller: ADMIN,
    }
    await provider.setPlaybackPrefs(prefs)
    await provider.setSeriesLanguage(language)
    expect((await provider.getPlaybackPrefs({ caller: VIEWER })).audioLanguage).toBe('it')
    expect((await provider.getPlaybackPrefs({ caller: ADMIN })).audioLanguage).toBe('en')
    expect(
      (await provider.getSeriesLanguage({ seriesId: SERIES, caller: VIEWER })).audioLanguage,
    ).toBe('it')
    expect(
      (await provider.getSeriesLanguage({ seriesId: SERIES, caller: ADMIN })).audioLanguage,
    ).toBe('en')
  })

  it('what a series lacks is answered only to a person who may see the series', async () => {
    const day = '2001-01-01'
    await real.db.upsertMany(
      FOLLOWED,
      ['id'],
      [
        {
          id: SERIES,
          kind: 'series',
          tmdbId: 1399,
          title: 'Alpha',
          year: 2020,
          fromSeason: 1,
          createdAt: 1,
          catalogRefreshedAt: 1,
        },
      ],
    )
    await real.db.upsertMany(
      FOLLOWED_EPISODES,
      ['followId', 'season', 'episode'],
      [1, 2, 3].map((episode) => ({
        followId: SERIES,
        season: 1,
        episode,
        title: `E${episode}`,
        airDate: day,
        refreshedAt: 1,
      })),
    )
    const ask = (caller: CapCaller) =>
      provider.listAbsentEpisodes({ seriesId: SERIES, seasonNumber: 1, caller })
    expect(await ask(VIEWER)).not.toBeNull()
    await store.setItemBlocks(SERIES, [VIEWER.userId])
    expect(await ask(VIEWER)).toBeNull()
    expect(await ask(ADMIN)).not.toBeNull()
    const unknown = { seriesId: 'no-such-series', seasonNumber: 1, caller: ADMIN }
    expect(await provider.listAbsentEpisodes(unknown)).toBeNull()
  })

  /**
   * Alpha is followed and in the library, Beta is followed and is not. Answers how to ask for the
   * titles of every follow read, and for the episodes of Alpha.
   */
  const followTwo = async () => {
    const follow = { fromSeason: 1, createdAt: 1, year: 2020 }
    await real.db.upsertMany(
      FOLLOWED,
      ['id'],
      [
        { ...follow, id: SERIES, kind: 'series', tmdbId: 1399, title: 'Alpha' },
        { ...follow, id: 'tmdb:55', kind: 'series', tmdbId: 55, title: 'Beta' },
      ],
    )
    const today = new Date(1)
    const pad = (value: number): string => String(value).padStart(2, '0')
    const airDate = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
    await real.db.upsertMany(
      FOLLOWED_EPISODES,
      ['followId', 'season', 'episode'],
      [SERIES, 'tmdb:55'].map((followId) => ({
        followId,
        season: 9,
        episode: 9,
        title: null,
        airDate,
        refreshedAt: 1,
      })),
    )
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      (await queryAll(real.db, ITEMS, 'id', { where: { id: SERIES } })).map((row) => ({
        ...row,
        tmdbId: 1399,
      })),
    )
    hits = [
      { id: 1399, name: 'Alpha' },
      { id: 55, name: 'Beta' },
    ]
    const titles = async (caller: CapCaller | undefined) => {
      // An addon's own call carries no caller: the type names the session one only.
      const as = <T extends object>(input: T): T & { caller: CapCaller } =>
        Object.assign({ caller: ADMIN }, input, { caller })
      const [followed, wanted, calendar, found] = await Promise.all([
        provider.listFollowed(as({})),
        provider.wanted(as({ limit: 1 })),
        provider.calendar(as({ days: 1, includeToday: true })),
        provider.searchSeries(as({ term: 'a' })),
      ])
      return {
        followed: followed.map((entry) => entry.title),
        wanted: wanted.map((entry) => entry.kind === 'series' && entry.seriesTitle),
        calendar: calendar.map((entry) => entry.kind === 'series' && entry.seriesTitle),
        found: found.map((entry) => entry.title),
      }
    }
    const episodes = (caller: CapCaller | undefined) =>
      provider.followEpisodes(Object.assign({ caller: ADMIN }, { followId: SERIES }, { caller }))
    return { titles, episodes }
  }
  const all = {
    followed: ['Alpha', 'Beta'],
    wanted: ['Alpha'],
    calendar: ['Alpha', 'Beta'],
    found: ['Alpha', 'Beta'],
  }
  const only = (title: string) => ({
    followed: [title],
    wanted: [title],
    calendar: [title],
    found: [title],
  })
  const none = { followed: [], wanted: [], calendar: [], found: [] }

  it('a followed title hidden from a person is in none of their follow lists, and in all of the others', async () => {
    const { titles, episodes } = await followTwo()
    await store.setItemBlocks(SERIES, [VIEWER.userId])
    expect(await titles(ADMIN)).toEqual(all)
    expect(await titles(undefined)).toEqual(all)
    // The limit counts what the person may see, so a hidden title does not use up their place.
    expect(await titles(VIEWER)).toEqual(only('Beta'))
    expect(await episodes(ADMIN)).toHaveLength(1)
    expect(await episodes(undefined)).toHaveLength(1)
    await expect(episodes(VIEWER)).rejects.toThrow(`unknown-follow: ${SERIES} is not followed`)
  })

  it("a followed title whose hidden-title row names no person is in nobody's follow lists", async () => {
    const { titles } = await followTwo()
    await store.setItemBlocks(SERIES, ['[]'])
    for (const caller of [ADMIN, VIEWER]) expect(await titles(caller)).toEqual(only('Beta'))
  })

  it('the follow lists and the searches keep to the age limit of who asks, an administrator too', async () => {
    const { titles, episodes } = await followTwo()
    const rate = async (rating: string, id = SERIES): Promise<void> => {
      const [row] = await queryAll(real.db, ITEMS, 'id', { where: { id: SERIES } })
      const details = { ...NO_DETAILS, certification: rating, certificationCountry: 'US' }
      await real.db.upsertMany(ITEMS, ['id'], [{ ...row, id, details }])
    }
    const refusal = `unknown-follow: ${SERIES} is not followed`
    await store.ageLimits.set(ADMIN.userId, { maxAge: 12 })
    // Its rating is within the limit. Beta is not in the library: nobody told its age.
    await rate('TV-G')
    expect(await titles(ADMIN)).toEqual(only('Alpha'))
    expect(await episodes(ADMIN)).toHaveLength(1)
    // Shown with the switch, as everything whose age is not known.
    await store.ageLimits.set(ADMIN.userId, { showUnrated: true })
    expect(await titles(ADMIN)).toEqual(all)
    // Another copy with a rating above the limit hides the title, whatever the switch.
    await rate('TV-MA', 'another-copy')
    expect(await titles(ADMIN)).toEqual(only('Beta'))
    await expect(episodes(ADMIN)).rejects.toThrow(refusal)
    await store.ageLimits.set(ADMIN.userId, { showUnrated: false })
    expect(await titles(ADMIN)).toEqual(none)
    // Somebody without a limit, and an addon's own call, read them all.
    expect(await titles(VIEWER)).toEqual(all)
    expect(await titles(undefined)).toEqual(all)
    expect(await episodes(undefined)).toHaveLength(1)
  })
})
