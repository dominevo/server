import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { newItem } from '../new-item.js'
import { PROGRESS_PLAYING_WINDOW_MS, PROGRESS_WRITE_INTERVAL_MS } from '../progress-cadence.js'
import { CONTINUE_HIDDEN, ITEMS, PROGRESS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb, type RecordingLogger } from './helpers.js'

const MOVIE = 'folder:m:1'
const SERIES = 'folder:s:1'
const OTHER_SERIES = 'folder:s:2'
const ep = (series: string, n: number): string => `${series}:e:1${n}`
const TABLET = { id: 'tablet-0001', name: 'Living room tablet' }
const PHONE = { id: 'phone-00001', name: 'Pocket phone' }

describe('Continuity between devices, over the real SQLite store', () => {
  let real: RealDb
  let store: LibraryStore
  let logger: RecordingLogger
  /** The hub's clock: every read moves it one millisecond, a spec sets it to jump. */
  let hubClock = 0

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
    logger = recordingLogger()
    hubClock = 1_000_000
    store = new LibraryStore(
      real.db,
      logger,
      () => 'en',
      () => (hubClock += 1),
    )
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

    it('marking a title watched clears the device: no device wrote that position', async () => {
      await play('ann', MOVIE, 100, TABLET)
      const marked = await store.markWatched('ann', { itemId: MOVIE, updatedAt: 200 })
      expect(marked.device).toBeNull()
      expect((await store.getProgress('ann', MOVIE))?.device).toBeNull()
      await play('ann', MOVIE, 300, PHONE)
      await store.markWatched('ann', { itemId: MOVIE, watched: false, updatedAt: 400 })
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

  describe('playing now on a device, by the time the hub received the position', () => {
    it('the window is derived from how often the player writes', () => {
      expect(PROGRESS_PLAYING_WINDOW_MS).toBe(2 * PROGRESS_WRITE_INTERVAL_MS)
    })

    it('a position that just reached the hub from a device is recent, whatever the device clock says', async () => {
      // the tablet's own clock is a day behind the hub's
      const written = await play('ann', MOVIE, 100, TABLET)
      expect(written.recent).toBe(true)
      expect((await store.getProgress('ann', MOVIE))?.recent).toBe(true)
      expect((await store.getItem('ann', MOVIE))?.progress?.recent).toBe(true)
      expect((await store.listContinue('ann'))[0]?.progress.recent).toBe(true)
    })

    it('is no longer recent once the window passed on the hub clock, with nothing new received', async () => {
      await play('ann', MOVIE, 100, TABLET)
      hubClock += PROGRESS_PLAYING_WINDOW_MS - 10
      expect((await store.getProgress('ann', MOVIE))?.recent).toBe(true)
      hubClock += 20
      expect((await store.getProgress('ann', MOVIE))?.recent).toBe(false)
      // a device clock far ahead does not keep it playing
      await play('ann', MOVIE, Number.MAX_SAFE_INTEGER - 1, TABLET)
      hubClock += PROGRESS_PLAYING_WINDOW_MS + 10
      expect((await store.getProgress('ann', MOVIE))?.recent).toBe(false)
    })

    it('a write made on pause or exit says playback stopped: not recent at once, whatever the window', async () => {
      await play('ann', MOVIE, 100, TABLET)
      const stopped = await store.setProgress('ann', {
        itemId: MOVIE,
        positionMs: 300_000,
        durationMs: 6_000_000,
        updatedAt: 200,
        device: TABLET,
        playing: false,
      })
      expect(stopped).toMatchObject({ device: TABLET, recent: false })
      expect((await store.getProgress('ann', MOVIE))?.recent).toBe(false)
      expect((await store.listContinue('ann'))[0]?.progress.recent).toBe(false)
    })

    it('a write that says playback goes on is recent, and so is one from an app that does not say', async () => {
      const going = await store.setProgress('ann', {
        itemId: MOVIE,
        positionMs: 300_000,
        durationMs: 6_000_000,
        updatedAt: 100,
        device: TABLET,
        playing: true,
      })
      expect(going.recent).toBe(true)
      // an older app sends no such field: the arrival time alone decides, as before
      const silent = await store.setProgress('ann', {
        itemId: MOVIE,
        positionMs: 360_000,
        durationMs: 6_000_000,
        updatedAt: 200,
        device: TABLET,
      })
      expect(silent.recent).toBe(true)
      expect((await store.getProgress('ann', MOVIE))?.recent).toBe(true)
    })

    it('a write that lost to a newer one does not make the stored position recent', async () => {
      await play('ann', MOVIE, 200, TABLET)
      hubClock += PROGRESS_PLAYING_WINDOW_MS + 10
      const answered = await play('ann', MOVIE, 150, PHONE)
      expect(answered).toMatchObject({ device: TABLET, recent: false })
    })

    it('a position no device signed, a mark and a finished title are never recent', async () => {
      expect((await play('ann', MOVIE, 100)).recent).toBe(false)
      await play('ann', MOVIE, 200, TABLET)
      expect((await store.markWatched('ann', { itemId: MOVIE, updatedAt: 300 })).recent).toBe(false)
      const finished = await play('ann', MOVIE, 400, TABLET, 5_999_000)
      expect(finished).toMatchObject({ watched: true, recent: false })
    })

    it('a row written before the arrival time was kept is not recent', async () => {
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
            deviceId: TABLET.id,
            deviceName: TABLET.name,
          },
        ],
      )
      expect((await store.getProgress('ann', MOVIE))?.recent).toBe(false)
    })
  })

  describe('remove from continue watching', () => {
    const marks = async () =>
      (await real.db.query(CONTINUE_HIDDEN, { where: { userId: 'ann' } })).map((row) => row.key)

    it('is decided on the hub clock: a device whose clock runs ahead does not keep a series hidden', async () => {
      // the tablet's clock is an hour ahead; the phone's is right
      await play('ann', ep(SERIES, 1), 9_000_000, TABLET)
      await store.dismissContinue('ann', ep(SERIES, 1))
      expect(await continueIds('ann')).toEqual([])
      await play('ann', ep(SERIES, 2), 5_400_000, PHONE)
      expect(await continueIds('ann')).toContain(ep(SERIES, 2))
    })

    it('a mark is dropped once a later position made it useless, and removing again works', async () => {
      await play('ann', MOVIE, 100)
      await store.dismissContinue('ann', MOVIE)
      expect(await marks()).toEqual([MOVIE])
      await play('ann', MOVIE, 101, undefined, 61_000)
      expect(await marks()).toEqual([])
      expect(await store.dismissContinue('ann', MOVIE)).toEqual({ dismissed: true })
      expect(await continueIds('ann')).toEqual([])
    })

    it("a series' mark is dropped by a position in any of its episodes, and no other mark with it", async () => {
      await play('ann', ep(SERIES, 1), 100)
      await play('ann', MOVIE, 100)
      await store.dismissContinue('ann', ep(SERIES, 1))
      await store.dismissContinue('ann', MOVIE)
      await play('ann', ep(SERIES, 2), 110)
      expect(await marks()).toEqual([MOVIE])
    })

    it('a write that lost to a newer one drops no mark', async () => {
      await play('ann', MOVIE, 100)
      await store.dismissContinue('ann', MOVIE)
      await play('ann', MOVIE, 90, undefined, 10_000)
      expect(await marks()).toEqual([MOVIE])
    })

    it('logs the removal with the item it was asked for', async () => {
      await play('ann', ep(SERIES, 2), 100)
      await store.dismissContinue('ann', ep(SERIES, 2))
      const line = logger.lines.find((l) => l.message.includes('continue watching'))
      expect(line?.tags).toEqual({ itemId: ep(SERIES, 2) })
    })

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
      subtitleLook: null,
    }

    it('a person who chose nothing has every field null', async () => {
      expect(await store.getPlaybackPrefs('ann')).toEqual(NOTHING)
    })

    it('keeps how the subtitles look, per person, beside the other preferences', async () => {
      const look = {
        preset: 'box',
        size: 120,
        colour: 'white',
        height: 8,
        outline: 'normal',
        background: 75,
      } as const
      await store.setPlaybackPrefs('ann', { audioLanguage: 'it' })
      await store.setPlaybackPrefs('ann', { subtitleLook: look })
      const kept = await store.getPlaybackPrefs('ann')
      expect(kept.subtitleLook).toEqual(look)
      expect(kept.audioLanguage).toBe('it')
      expect((await store.getPlaybackPrefs('bob')).subtitleLook).toBeNull()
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

    it('answers nothing for a series the person may not see, and keeps what they chose', async () => {
      await store.setSeriesLanguage('ann', SERIES, { audioLanguage: 'ja' })
      await store.setItemBlocks(SERIES, ['ann'])
      expect(await store.getSeriesLanguage('ann', SERIES)).toEqual(NOTHING)
      await store.setItemBlocks(SERIES, [])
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
