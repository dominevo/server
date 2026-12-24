import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { newItem } from '../new-item.js'
import { ITEMS, PROGRESS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MOVIE = 'folder:m:1'
const SERIES = 'folder:s:1'
const OTHER_SERIES = 'folder:s:2'
const ep = (series: string, n: number): string => `${series}:e:1${n}`
const TABLET = { id: 'tablet-0001', name: 'Living room tablet' }
const PHONE = { id: 'phone-00001', name: 'Pocket phone' }

describe('Continuity between devices, over the real SQLite store', () => {
  let real: RealDb
  let store: LibraryStore

  async function seed(): Promise<void> {
    const episodes = (series: string) =>
      [1, 2, 3].map((n) =>
        newItem({
          id: ep(series, n),
          kind: 'episode',
          title: `E${n}`,
          sourceId: 'folder',
          topLevel: false,
          parentId: series,
          seasonNumber: 1,
          episodeNumber: n,
          filePath: `/lib/${series}/E${n}.mkv`,
        }),
      )
    const rows = [
      newItem({
        id: MOVIE,
        kind: 'movie',
        title: 'A movie',
        sourceId: 'folder',
        topLevel: true,
        filePath: '/lib/movie.mkv',
      }),
      newItem({ id: SERIES, kind: 'series', title: 'A', sourceId: 'folder', topLevel: true }),
      newItem({ id: OTHER_SERIES, kind: 'series', title: 'B', sourceId: 'folder', topLevel: true }),
      ...episodes(SERIES),
      ...episodes(OTHER_SERIES),
    ]
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      rows.map(({ addedHint: _a, titlePlaceholder: _t, ...row }) => ({
        ...row,
        addedAt: 1,
        seenAt: 1,
      })),
    )
  }
  const play = (
    userId: string,
    itemId: string,
    updatedAt: number,
    device?: { id: string; name: string | null },
    positionMs = 60_000,
  ) =>
    store.setProgress(userId, {
      itemId,
      positionMs,
      durationMs: 6_000_000,
      updatedAt,
      ...(device === undefined ? {} : { device }),
    })
  const continueIds = async (userId: string) =>
    (await store.listContinue(userId)).map((entry) => entry.item.id)

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, recordingLogger())
    await store.init()
    await seed()
  })
  afterEach(() => real.close())

  describe('the device is stored with the position', () => {
    it('a position names the device that wrote it, on every read', async () => {
      const written = await play('ann', MOVIE, 100, TABLET)
      expect(written.device).toEqual(TABLET)
      expect((await store.getProgress('ann', MOVIE))?.device).toEqual(TABLET)
      expect((await store.getItem('ann', MOVIE))?.progress?.device).toEqual(TABLET)
      const [entry] = await store.listContinue('ann')
      expect(entry?.progress.device).toEqual(TABLET)
    })

    it('an older write replaces neither the position nor the device of a newer one', async () => {
      await play('ann', MOVIE, 200, TABLET, 90_000)
      const answered = await play('ann', MOVIE, 150, PHONE, 30_000)
      expect(answered).toMatchObject({ positionMs: 90_000, updatedAt: 200, device: TABLET })
      expect(await store.getProgress('ann', MOVIE)).toMatchObject({
        positionMs: 90_000,
        device: TABLET,
      })
    })

    it('a newer write moves the device with the position', async () => {
      await play('ann', MOVIE, 100, TABLET)
      await play('ann', MOVIE, 200, PHONE, 120_000)
      expect(await store.getProgress('ann', MOVIE)).toMatchObject({
        positionMs: 120_000,
        device: PHONE,
      })
    })

    it('a newer write that names no device leaves none: the old name is not kept on a position it did not write', async () => {
      await play('ann', MOVIE, 100, TABLET)
      await play('ann', MOVIE, 200)
      expect((await store.getProgress('ann', MOVIE))?.device).toBeNull()
    })

    it('a device without a name is stored without one', async () => {
      await play('ann', MOVIE, 100, { id: 'browser-0001', name: null })
      expect((await store.getProgress('ann', MOVIE))?.device).toEqual({
        id: 'browser-0001',
        name: null,
      })
    })

    it('a row written before the device was kept reads as no device', async () => {
      await real.db.upsertMany(
        PROGRESS,
        ['userId', 'itemId'],
        [
          {
            userId: 'ann',
            itemId: MOVIE,
            positionMs: 5,
            durationMs: 10_000,
            updatedAt: 1,
            watched: false,
          },
        ],
      )
      expect((await store.getProgress('ann', MOVIE))?.device).toBeNull()
    })

    it("one person's device is never answered to another", async () => {
      await play('ann', MOVIE, 100, TABLET)
      expect(await store.getProgress('bob', MOVIE)).toBeNull()
      await play('bob', MOVIE, 300, PHONE)
      expect((await store.getProgress('ann', MOVIE))?.device).toEqual(TABLET)
      expect((await store.getItem('bob', MOVIE))?.progress?.device).toEqual(PHONE)
    })
  })

  describe('remove from continue watching', () => {
    it('takes a movie out of the row and keeps its position', async () => {
      await play('ann', MOVIE, 100)
      expect(await store.dismissContinue('ann', MOVIE)).toEqual({ dismissed: true })
      expect(await continueIds('ann')).toEqual([])
      expect(await store.getProgress('ann', MOVIE)).toMatchObject({
        positionMs: 60_000,
        updatedAt: 100,
        watched: false,
      })
    })

    it('the title returns when the person plays it again', async () => {
      await play('ann', MOVIE, 100)
      await store.dismissContinue('ann', MOVIE)
      await play('ann', MOVIE, 101, undefined, 61_000)
      expect(await continueIds('ann')).toEqual([MOVIE])
    })

    it('a late replay of an older write does not bring it back', async () => {
      await play('ann', MOVIE, 100)
      await store.dismissContinue('ann', MOVIE)
      await play('ann', MOVIE, 90, undefined, 10_000)
      expect(await continueIds('ann')).toEqual([])
    })

    it('a series is removed whole, by any of its episodes, and its watched marks stay', async () => {
      await store.markWatched('ann', { itemId: ep(SERIES, 1), updatedAt: 100 })
      await play('ann', ep(SERIES, 2), 110)
      await play('ann', ep(OTHER_SERIES, 1), 105)
      expect(await continueIds('ann')).toEqual([ep(SERIES, 2), ep(OTHER_SERIES, 1)])
      expect(await store.dismissContinue('ann', ep(SERIES, 2))).toEqual({ dismissed: true })
      expect(await continueIds('ann')).toEqual([ep(OTHER_SERIES, 1)])
      expect((await store.getProgress('ann', ep(SERIES, 1)))?.watched).toBe(true)
      expect((await store.getProgress('ann', ep(SERIES, 2)))?.positionMs).toBe(60_000)
    })

    it('an up-next entry is removed by the episode it offers, and returns when the series is played', async () => {
      await store.markWatched('ann', { itemId: ep(SERIES, 1), updatedAt: 100 })
      expect(await continueIds('ann')).toEqual([ep(SERIES, 2)])
      expect(await store.dismissContinue('ann', ep(SERIES, 2))).toEqual({ dismissed: true })
      expect(await continueIds('ann')).toEqual([])
      await play('ann', ep(SERIES, 2), 120)
      expect(await continueIds('ann')).toEqual([ep(SERIES, 2)])
    })

    it('removing twice is the same as once, and removing what was never started says so', async () => {
      await play('ann', MOVIE, 100)
      await store.dismissContinue('ann', MOVIE)
      expect(await store.dismissContinue('ann', MOVIE)).toEqual({ dismissed: true })
      expect(await store.dismissContinue('ann', ep(OTHER_SERIES, 1))).toEqual({ dismissed: false })
      expect(await store.dismissContinue('ann', 'folder:m:nope')).toEqual({ dismissed: false })
    })

    it("removing is one person's: the other still has the title", async () => {
      await play('ann', MOVIE, 100)
      await play('bob', MOVIE, 100)
      await store.dismissContinue('ann', MOVIE)
      expect(await continueIds('ann')).toEqual([])
      expect(await continueIds('bob')).toEqual([MOVIE])
    })
  })

  describe('playback preferences of a person', () => {
    const NOTHING = {
      autoplayNext: null,
      stillWatching: null,
      stillWatchingAfter: null,
      introSkip: null,
      audioLanguage: null,
      subtitleLanguage: null,
    }

    it('a person who chose nothing has every field null', async () => {
      expect(await store.getPlaybackPrefs('ann')).toEqual(NOTHING)
    })

    it('a write touches only the fields it names', async () => {
      await store.setPlaybackPrefs('ann', { audioLanguage: 'it', autoplayNext: false })
      const after = await store.setPlaybackPrefs('ann', { introSkip: 'auto' })
      expect(after).toEqual({
        ...NOTHING,
        audioLanguage: 'it',
        autoplayNext: false,
        introSkip: 'auto',
      })
      expect(await store.getPlaybackPrefs('ann')).toEqual(after)
    })

    it('"no preference" is a choice: the empty language is kept, not read as never chosen', async () => {
      await store.setPlaybackPrefs('ann', { subtitleLanguage: '' })
      expect((await store.getPlaybackPrefs('ann')).subtitleLanguage).toBe('')
    })

    it('a hand-over fills only what the hub does not hold yet', async () => {
      await store.setPlaybackPrefs('ann', { audioLanguage: 'it', autoplayNext: false })
      const after = await store.setPlaybackPrefs(
        'ann',
        { audioLanguage: 'en', autoplayNext: true, subtitleLanguage: 'de', stillWatching: true },
        true,
      )
      expect(after).toEqual({
        ...NOTHING,
        audioLanguage: 'it',
        autoplayNext: false,
        subtitleLanguage: 'de',
        stillWatching: true,
      })
    })

    it('two hand-overs at once never replace each other: each field is held by the first', async () => {
      const [a, b] = await Promise.all([
        store.setPlaybackPrefs('ann', { audioLanguage: 'it' }, true),
        store.setPlaybackPrefs('ann', { audioLanguage: 'en', subtitleLanguage: 'de' }, true),
      ])
      expect(a.audioLanguage).toBe('it')
      expect(b).toMatchObject({ audioLanguage: 'it', subtitleLanguage: 'de' })
    })

    it("one person's preferences are never read or changed by another's", async () => {
      await store.setPlaybackPrefs('ann', { audioLanguage: 'it' })
      expect(await store.getPlaybackPrefs('bob')).toEqual(NOTHING)
      await store.setPlaybackPrefs('bob', { audioLanguage: 'en', introSkip: 'off' })
      expect(await store.getPlaybackPrefs('ann')).toEqual({ ...NOTHING, audioLanguage: 'it' })
    })
  })

  describe('the language chosen inside a series', () => {
    const NOTHING = { audioLanguage: null, subtitleMode: null, subtitleLanguage: null }

    it('nothing chosen is every field null', async () => {
      expect(await store.getSeriesLanguage('ann', SERIES)).toEqual(NOTHING)
    })

    it('is remembered for that person and that series only', async () => {
      await store.setSeriesLanguage('ann', SERIES, {
        audioLanguage: 'ja',
        subtitleMode: 'language',
        subtitleLanguage: 'it',
      })
      expect(await store.getSeriesLanguage('ann', SERIES)).toEqual({
        audioLanguage: 'ja',
        subtitleMode: 'language',
        subtitleLanguage: 'it',
      })
      expect(await store.getSeriesLanguage('ann', OTHER_SERIES)).toEqual(NOTHING)
      expect(await store.getSeriesLanguage('bob', SERIES)).toEqual(NOTHING)
    })

    it('a write touches only the fields it names, and "off" forgets no audio choice', async () => {
      await store.setSeriesLanguage('ann', SERIES, { audioLanguage: 'ja' })
      const after = await store.setSeriesLanguage('ann', SERIES, { subtitleMode: 'off' })
      expect(after).toEqual({ audioLanguage: 'ja', subtitleMode: 'off', subtitleLanguage: null })
    })

    it("another person's write leaves mine as it was", async () => {
      await store.setSeriesLanguage('ann', SERIES, { audioLanguage: 'ja' })
      await store.setSeriesLanguage('bob', SERIES, { audioLanguage: 'en' })
      expect((await store.getSeriesLanguage('ann', SERIES)).audioLanguage).toBe('ja')
    })

    it('is refused for what is not a series the person can see', async () => {
      await expect(store.setSeriesLanguage('ann', MOVIE, { audioLanguage: 'ja' })).rejects.toThrow(
        /series/,
      )
      await expect(
        store.setSeriesLanguage('ann', 'folder:s:nope', { audioLanguage: 'ja' }),
      ).rejects.toThrow(/series/)
    })
  })
})
