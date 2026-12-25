import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CapCaller, IMediaLibraryProvider } from '@dominevo/types'
import { FollowService } from '../follow-service.js'
import { LibraryStore } from '../library-store.js'
import { createMediaLibraryProvider } from '../provider.js'
import { ScanController } from '../scan-controller.js'
import { StreamingSearch } from '../streaming.js'
import { scanLibrary } from '../scanner.js'
import { FOLLOWED, FOLLOWED_EPISODES } from '../rows.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MOVIE = 'arr-movies:m:7'
const SERIES = 'arr-series:s:1'
const VIEWER: CapCaller = { userId: 'viewer-one', isAdmin: false }
const ADMIN: CapCaller = { userId: 'the-admin', isAdmin: true }
const TABLET = { id: 'tablet-0001', name: 'Living room tablet' }

describe('mediaLibrary continuity through the provider: a person, admins included, has only their own', () => {
  let real: RealDb
  let provider: IMediaLibraryProvider
  let store: LibraryStore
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
      new FollowService({
        db: real.db,
        logger,
        now: () => 1,
        tmdb: refused,
        seriesRoots: refused,
        movieRoots: refused,
        tmdbClient: refused,
        libraryRoots: refused,
        rescan: () => false,
      }),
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
})
