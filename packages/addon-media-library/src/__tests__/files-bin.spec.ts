import { existsSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chosenWrite } from '../chosen-store.js'
import { CHOSEN_MATCHES, PROGRESS, WATCHLIST } from '../rows.js'
import {
  ADMIN,
  DAY,
  EPISODE_1,
  EPISODE_2,
  FILM,
  type FilesRig,
  filesRig,
  PICTURE_1,
  SHOW_POSTER,
  SUBTITLE_1,
} from './files-rig.js'

const E1 = 'Show S01E01.mkv'
const E2 = 'Show S01E02.mkv'

describe('the files of a title and its bin', () => {
  let rig: FilesRig
  beforeEach(async () => {
    rig = await filesRig()
  })
  afterEach(() => rig.close())

  const binEpisodes = async (names: readonly string[] = [E1, E2], stopFetching = false) => {
    const series = await rig.item('series')
    const ids = await rig.fileIds(series.id)
    return rig.service().provider.binFiles({
      itemId: series.id,
      fileIds: names.map((name) => ids.get(name) ?? name),
      stopFetching,
      caller: ADMIN,
    })
  }

  it('lists what a title holds, with what goes with its videos', async () => {
    const series = await rig.item('series')

    const title = await rig.service().provider.getTitleFiles({ itemId: series.id, caller: ADMIN })

    expect(title.fileCount).toBe(2)
    expect(title.extras.count).toBe(2)
    expect(title.seasons[0]?.files.map((file) => file.state)).toEqual(['free', 'free'])
    expect(title.folders[0]?.path.endsWith('Show (2020)')).toBe(true)
    expect(title.folders[0]?.freeBytes).toBeGreaterThan(0)
  })

  it('moves a video with the files named after it, and leaves the folder files', async () => {
    const moved = await binEpisodes([E1])

    expect(moved.results.map((result) => result.refusal)).toEqual([null, null, null])
    expect([rig.has(EPISODE_1), rig.has(SUBTITLE_1), rig.has(PICTURE_1)]).toEqual([
      false,
      false,
      false,
    ])
    expect([rig.has(EPISODE_2), rig.has(SHOW_POSTER)]).toEqual([true, true])
    expect(rig.rescans.count).toBe(1)
    const bin = await rig.service().provider.listBin({ caller: ADMIN })
    expect(bin.entries).toMatchObject([{ files: 3, daysLeft: 30 }])
  })

  it('refuses each busy file with its reason and moves the others', async () => {
    const first = await rig.item('episode', 1)
    const release = rig.activity.hold(first.id)
    await expect(binEpisodes()).resolves.toMatchObject({
      results: [
        { name: E1, refusal: 'playing' },
        { name: E2, refusal: null },
      ],
    })
    release()
    expect([rig.has(EPISODE_1), rig.has(SUBTITLE_1), rig.has(EPISODE_2)]).toEqual([
      true,
      true,
      false,
    ])

    await rig.real.db.upsertMany(
      PROGRESS,
      ['userId', 'itemId'],
      [
        {
          userId: 'someone',
          itemId: first.id,
          positionMs: 1,
          durationMs: 10,
          updatedAt: 1,
          watched: false,
          receivedAt: Date.now(),
          playing: true,
          deviceId: 'tablet',
        },
      ],
    )
    await expect(binEpisodes([E1])).resolves.toMatchObject({
      moved: 0,
      entryId: null,
      results: [{ refusal: 'playing' }],
    })
    await rig.real.db.deleteWhere(PROGRESS, { where: { userId: 'someone' } })

    rig.activity.converting('stream', first.id, 60_000)
    await expect(binEpisodes([E1])).resolves.toMatchObject({
      results: [{ refusal: 'converting' }],
    })
    rig.activity.ended('stream')

    rig.settings.scanning = true
    await expect(binEpisodes([E1])).resolves.toMatchObject({
      results: [{ refusal: 'scanning' }],
    })
    rig.settings.scanning = false

    const now = new Date()
    utimesSync(rig.path(EPISODE_1), now, now)
    await expect(binEpisodes([E1])).resolves.toMatchObject({
      results: [{ refusal: 'incoming' }],
    })
    expect(rig.has(EPISODE_1)).toBe(true)
  })

  it('refuses a file replaced since the index', async () => {
    writeFileSync(rig.path(EPISODE_1), 'a longer replacement that the index never read')
    utimesSync(rig.path(EPISODE_1), new Date('2020-02-02'), new Date('2020-02-02'))

    await expect(binEpisodes([E1])).resolves.toMatchObject({
      moved: 0,
      results: [{ refusal: 'changed' }],
    })
    expect(rig.has(EPISODE_1)).toBe(true)
  })

  it('never overwrites what is at the old path when restoring', async () => {
    const moved = await binEpisodes([E1])
    rig.write(EPISODE_1, 'a new download')

    const restored = await rig
      .service()
      .provider.restoreBinEntry({ entryId: moved.entryId ?? '', caller: ADMIN })

    expect(restored.results.find((result) => result.name === E1)?.refusal).toBe('target-exists')
    await expect(readFile(rig.path(EPISODE_1), 'utf8')).resolves.toBe('a new download')
    expect(rig.has(SUBTITLE_1)).toBe(true)
    const bin = await rig.service().provider.listBin({ caller: ADMIN })
    expect(bin.entries).toMatchObject([{ files: 1 }])
  })

  it('keeps ids, marks, progress, watchlist and chosen match through bin, scan and restore', async () => {
    const series = await rig.item('series')
    const before = await rig.store.queryItems({ orderBy: { field: 'id', direction: 'asc' } })
    const first = await rig.item('episode', 1)
    await rig.store.markWatched('viewer', { itemId: first.id, updatedAt: 5 })
    await rig.store.setWatchlisted('viewer', series.id, true)
    const choice = {
      itemId: series.id,
      kind: 'series' as const,
      tmdbId: 7,
      chosenBy: 'admin',
      chosenAt: 1,
      sourceSays: null,
      goneAt: null,
    }
    await rig.real.db.transact([chosenWrite(choice)])
    const marks = await rig.store.progressOf('viewer')

    const moved = await binEpisodes()
    await rig.scan()
    // The scan ignores the bin: nothing in it is catalogued, and the title is gone for everyone.
    const during = await rig.store.queryItems({})
    expect(during.map((row) => row.kind)).toEqual(['movie'])
    expect(during.every((row) => !row.filePath?.includes('.dominevo-bin'))).toBe(true)
    await expect(rig.store.watchlistIds('viewer')).resolves.toEqual([])

    await rig.service().provider.restoreBinEntry({ entryId: moved.entryId ?? '', caller: ADMIN })
    const appeared = await rig.scan()

    const after = await rig.store.queryItems({ orderBy: { field: 'id', direction: 'asc' } })
    expect(after.map((row) => [row.id, row.addedAt, row.filePath])).toEqual(
      before.map((row) => [row.id, row.addedAt, row.filePath]),
    )
    expect(appeared).toEqual([])
    await expect(rig.store.progressOf('viewer')).resolves.toEqual(marks)
    await expect(rig.store.watchlistIds('viewer')).resolves.toEqual([series.id])
    await expect(rig.real.db.count(WATCHLIST)).resolves.toBe(1)
    await expect(
      rig.real.db.query(CHOSEN_MATCHES, { where: { itemId: series.id } }),
    ).resolves.toMatchObject([{ tmdbId: 7, goneAt: null }])
    expect((await rig.service().provider.listBin({ caller: ADMIN })).entries).toEqual([])
  })

  it('deletes only the entries whose stored date says their days are over', async () => {
    const moved = await binEpisodes([E1])
    const files = rig.service()
    const held = async () => (await files.provider.listBin({ caller: ADMIN })).entries

    await rig.days(29)
    await expect(held()).resolves.toMatchObject([{ daysLeft: 1 }])
    const aged = rig.clock.offset

    // A date ahead of the clock.
    rig.clock.offset = -DAY
    await files.expire()
    await expect(held()).resolves.toMatchObject([{ daysLeft: null }])

    // A setting that cannot be read.
    rig.clock.offset = aged + DAY
    rig.settings.keepDays = new Error('unreadable')
    await expect(files.expire()).rejects.toThrow('unreadable')
    rig.settings.keepDays = 30

    // A date that cannot be read.
    const entries = 'media-library:bin-entries'
    const [row] = await rig.real.db.query(entries, { where: { id: moved.entryId } })
    await rig.real.db.upsertMany(entries, ['id'], [{ ...row, binnedAt: null }])
    await files.expire()
    await expect(held()).resolves.toMatchObject([{ binnedAt: null, daysLeft: null }])

    await rig.real.db.upsertMany(entries, ['id'], [{ ...row }])
    rig.clock.offset += DAY
    await files.expire()
    await expect(held()).resolves.toEqual([])
    const history = await files.provider.listFileHistory({ caller: ADMIN })
    expect(history.map((line) => [line.operation, line.userName, line.files])).toEqual([
      ['expire', null, 3],
      ['bin', 'ada', 3],
    ])
  })

  it('tells the history of one title, filtered before the limit, with the title of a deletion', async () => {
    await binEpisodes([E1])
    const series = await rig.item('series')
    const movie = await rig.item('movie')
    const files = rig.service()
    const film = await files.provider.binFiles({
      itemId: movie.id,
      stopFetching: false,
      caller: ADMIN,
    })
    rig.clock.offset += 1_000
    await files.provider.emptyBin({ entryId: film.entryId ?? '', caller: ADMIN })

    const ofSeries = await files.provider.listFileHistory({
      itemId: series.id,
      limit: 1,
      caller: ADMIN,
    })
    expect(ofSeries).toMatchObject([{ operation: 'bin', itemId: series.id }])
    const ofFilm = await files.provider.listFileHistory({ itemId: movie.id, caller: ADMIN })
    expect(ofFilm).toMatchObject([
      { operation: 'empty', itemId: movie.id, title: movie.title },
      { operation: 'bin', itemId: movie.id },
    ])
  })

  it('empties one entry or all, from inside the bin only', async () => {
    await binEpisodes([E1])
    const movie = await rig.item('movie')
    const files = rig.service()
    const film = await files.provider.binFiles({
      itemId: movie.id,
      stopFetching: false,
      caller: ADMIN,
    })
    expect(rig.has(FILM)).toBe(false)

    await expect(
      files.provider.emptyBin({ entryId: film.entryId ?? '', caller: ADMIN }),
    ).resolves.toMatchObject({ removed: 1, failed: 0 })
    await expect(files.provider.emptyBin({ caller: ADMIN })).resolves.toMatchObject({
      removed: 3,
    })
    expect(existsSync(rig.path('.dominevo-bin'))).toBe(true)
    expect([rig.has(EPISODE_2), rig.has(SHOW_POSTER)]).toEqual([true, true])
  })

  it('unfollows only when the whole title leaves, and refuses part of a followed series', async () => {
    const series = await rig.item('series')
    rig.follows.listed = [
      {
        kind: 'series',
        id: series.id,
        tmdbId: 7,
        title: 'Show',
        year: 2020,
        fromSeason: 1,
        createdAt: 1,
        libraryItemId: series.id,
        airedCount: 2,
        missingCount: 0,
        nextAirDate: null,
        catalogRefreshedAt: null,
        ended: null,
      },
    ]
    rig.follows.episodes = [1, 2].map((episode) => ({
      season: 1,
      episode,
      absolute: episode,
      title: null,
      airDate: '2020-01-01',
      hasFile: true,
    }))
    const ids = await rig.fileIds(series.id)

    const preview = await rig.service().provider.previewFileBin({
      itemId: series.id,
      fileIds: [ids.get(E2) ?? ''],
      caller: ADMIN,
    })
    expect(preview.stopFetching).toBe('unavailable')
    expect(preview.refetchedEpisodes).toEqual([{ seasonNumber: 1, episodeNumber: 2 }])
    await expect(binEpisodes([E2], true)).rejects.toThrow('stop-fetching-unavailable')
    expect(rig.has(EPISODE_2)).toBe(true)

    await expect(binEpisodes([E1, E2], true)).resolves.toMatchObject({ stoppedFetching: true })
    expect(rig.unfollowed).toEqual([series.id])
  })
})
