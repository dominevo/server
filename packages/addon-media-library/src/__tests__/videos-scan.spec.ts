import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryBrowser } from '../library-browser.js'
import { LibraryStore, WatchlistKindError } from '../library-store.js'
import type { MetadataProvider } from '../metadata.js'
import { scanLibrary } from '../scanner.js'
import type { ResolvedSources } from '../settings.js'
import { scanRig } from './fixtures.js'
import { queryAll } from '../db.js'
import { hashKey, itemId } from '../naming.js'
import { ITEMS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const ROOT = '/mnt/videos'
const NOW = 1_800_000_000_000
const sources = (over: Partial<ResolvedSources>): ResolvedSources => ({
  series: null,
  movies: null,
  folderRoots: [],
  metadataSteps: ['local', 'tvmaze'],
  ...over,
})

describe('scanning a videos root', () => {
  let real: RealDb
  beforeEach(async () => {
    real = await openRealDb()
  })
  afterEach(() => real.close())

  /** A provider that answers every title and counts how often it was asked. */
  function spyProvider(): {
    readonly provider: MetadataProvider
    readonly asked: string[]
  } {
    const asked: string[] = []
    const provider: MetadataProvider = {
      id: 'tvmaze',
      kinds: ['movie', 'series'],
      identify: async (_kind, title) => {
        asked.push(title)
        return {
          providerId: 'tvmaze',
          remoteId: title,
          title: `Online ${title}`,
          year: 1999,
          overview: 'online',
          tvdbId: null,
          tmdbId: 1,
          imdbId: null,
          poster: '/p.jpg',
          fanart: null,
        }
      },
      episodes: async () => [],
    }
    return { provider, asked }
  }

  function videoRig(logger = recordingLogger()) {
    const rig = scanRig(real.db, logger)
    const paths = [
      `${ROOT}/Chan/2024-05-01 - First.mp4`,
      `${ROOT}/Chan/2024-07-01 - Third.mp4`,
      `${ROOT}/Chan/2024-06-01 - Second.mp4`,
      `${ROOT}/loose.mp4`,
      '/mnt/lib/Films/Zeta (2020)/zeta.mkv',
    ]
    for (const path of paths) rig.files.set(path, { size: 10, mtimeMs: 5_000 })
    const walk = async (root: string) => ({
      files: paths.filter((path) => path.startsWith(`${root}/`)).map((path) => ({ path })),
      complete: true,
      unreadable: [],
    })
    return { rig, logger, deps: { ...rig.deps, walk } }
  }

  it('asks no online provider about an album or a video, and says so once per scan', async () => {
    const { logger, deps } = videoRig()
    await new LibraryStore(real.db, logger).init()
    const { provider, asked } = spyProvider()
    await scanLibrary(
      { ...deps, providers: [provider] },
      sources({ folderRoots: ['/mnt/lib'], videoRoots: [ROOT] }),
    )
    // The movie of the media folder IS asked (the control); nothing of the videos root is.
    expect(asked).toEqual(['Zeta'])
    const skipped = logger.lines.filter((line) => line.message.includes('skip online metadata'))
    expect(skipped).toHaveLength(1)
    const store = new LibraryStore(real.db, logger)
    const items = await store.queryItems({})
    expect(items.find((item) => item.kind === 'album')?.title).toBe('Chan')
    expect(
      items
        .filter((item) => item.kind === 'video')
        .map((item) => item.title)
        .toSorted(),
    ).toEqual(['First', 'Second', 'Third', 'loose'])
    expect(items.find((item) => item.title === 'Online Zeta')).toBeDefined()
  })

  it('walks a path listed in both roots once, as videos, and logs it', async () => {
    const { logger, deps } = videoRig()
    await new LibraryStore(real.db, logger).init()
    await scanLibrary(deps, sources({ folderRoots: [ROOT], videoRoots: [ROOT] }))
    const items = await new LibraryStore(real.db, logger).queryItems({})
    expect(items.some((item) => item.kind === 'album')).toBe(true)
    expect(items.some((item) => item.kind === 'series' || item.kind === 'episode')).toBe(false)
    const lines = logger.lines.filter((line) => line.message.includes('both media and videos'))
    expect(lines).toHaveLength(1)
    expect(lines[0]?.level).toBe('warn')
  })

  it('moves the album to the top of recently added when a video lands, with the newEpisodes reason', async () => {
    const { logger, rig, deps } = videoRig()
    const store = new LibraryStore(real.db, logger)
    await store.init()
    const first = {
      ...deps,
      walk: async () => ({
        files: [{ path: `${ROOT}/Chan/2024-05-01 - First.mp4` }],
        complete: true,
        unreadable: [],
      }),
    }
    await scanLibrary(first, sources({ videoRoots: [ROOT] }))
    const album = (await store.queryItems({ where: { kind: 'album' } }))[0]
    expect(album?.recentAt).toBe(album?.addedAt)
    const chanOnly = {
      ...deps,
      now: () => NOW,
      walk: async () => ({
        files: ['2024-05-01 - First', '2024-07-01 - Third', '2024-06-01 - Second'].map((name) => ({
          path: `${ROOT}/Chan/${name}.mp4`,
        })),
        complete: true,
        unreadable: [],
      }),
    }
    await scanLibrary(chanOnly, sources({ videoRoots: [ROOT] }))
    const after = (await store.queryItems({ where: { kind: 'album' } }))[0]
    expect(after?.addedAt).toBe(album?.addedAt)
    expect(after?.recentAt).toBe(NOW)
    const [entry] = await store.listRecentlyAdded('ann')
    expect(entry?.kind).toBe('album')
    expect(entry?.reason).toBe('newEpisodes')
    expect(entry?.newEpisodeCount).toBe(2)
    // The batch opens on the album's newest video.
    const target = await store.queryItems({
      where: { id: entry?.targetEpisode?.itemId ?? '' },
    })
    expect(target[0]?.title).toBe('Third')
    expect(rig.probed.length).toBeGreaterThan(0)
  })

  it('lists an album newest published first, and the Videos list holds albums and loose videos', async () => {
    const { logger, deps } = videoRig()
    const store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(deps, sources({ videoRoots: [ROOT] }))
    const [album] = await store.queryItems({ where: { kind: 'album' } })
    const videos = await store.listAlbumVideos('ann', album?.id ?? '')
    expect(videos.map((video) => video.title)).toEqual(['Third', 'Second', 'First'])
    expect(videos[0]?.albumId).toBe(album?.id)
    expect(videos[0]?.playable).toBe(true)
    expect(videos[0]?.publishedAt).toBe(Date.UTC(2024, 6, 1))
    const page = await store.listVideos('ann')
    expect(page.items.map((item) => `${item.kind}:${item.title}`).toSorted()).toEqual([
      'album:Chan',
      'video:loose',
    ])
    expect(page.items.find((item) => item.kind === 'album')?.playable).toBe(false)
  })

  it('keeps videos out of the markers sweep and in the scrub-thumbnail sources', async () => {
    const { logger, deps } = videoRig()
    const store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(deps, sources({ videoRoots: [ROOT] }))
    expect(await store.markerSeasons()).toEqual([])
    const sources_ = await store.trickplaySources()
    expect(sources_).toHaveLength(4)
    const [loose] = await store.queryItems({ where: { title: 'loose' } })
    const detail = await store.getItem('ann', loose?.id ?? '')
    expect(detail?.markers.intro).toBeNull()
  })

  it('refuses to watchlist an album or a video, and writes nothing', async () => {
    const { logger, deps } = videoRig()
    const store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(deps, sources({ videoRoots: [ROOT] }))
    for (const kind of ['album', 'video'] as const) {
      const [row] = await store.queryItems({ where: { kind } })
      await expect(store.setWatchlisted('ann', row?.id ?? '', true)).rejects.toBeInstanceOf(
        WatchlistKindError,
      )
    }
    expect((await new LibraryBrowser(store).listWatchlist('ann', {})).total).toBe(0)
  })

  it('does not search subtitles online for a video or an album, and logs the skip; a movie still does', async () => {
    const { logger, deps } = videoRig()
    const store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(deps, sources({ folderRoots: ['/mnt/lib'], videoRoots: [ROOT] }))
    for (const kind of ['album', 'video'] as const) {
      const [row] = await store.queryItems({ where: { kind } })
      expect(await store.subtitleLookup('ann', row?.id ?? '')).toBeNull()
    }
    expect(
      logger.lines.filter((line) => line.message.includes('subtitle lookup skipped')),
    ).toHaveLength(2)
    const [movie] = await store.queryItems({ where: { kind: 'movie' } })
    expect((await store.subtitleLookup('ann', movie?.id ?? ''))?.kind).toBe('movie')
  })

  it('a videos folder nested in a media folder yields each file once, as a video', async () => {
    const { logger, rig, deps } = videoRig()
    const store = new LibraryStore(real.db, logger)
    await store.init()
    const inside = '/mnt/lib/yt/Chan/a.mp4'
    const sibling = '/mnt/lib/ytx/b.mkv'
    const all = [inside, sibling, '/mnt/lib/Films/Zeta (2020)/zeta.mkv']
    for (const path of all) rig.files.set(path, { size: 10, mtimeMs: 5_000 })
    const walk = async (root: string) => ({
      files: all.filter((path) => path.startsWith(`${root}/`)).map((path) => ({ path })),
      complete: true,
      unreadable: [],
    })
    await scanLibrary(
      { ...deps, walk },
      sources({ folderRoots: ['/mnt/lib'], videoRoots: ['/mnt/lib/yt'] }),
    )
    const items = await store.queryItems({})
    const filed = items.filter((item) => item.filePath !== null).map((item) => item.filePath)
    expect(filed.toSorted()).toEqual(all.toSorted())
    expect(items.find((item) => item.filePath === inside)?.kind).toBe('video')
    // A sibling that merely shares the prefix stays a media file.
    expect(items.find((item) => item.filePath === sibling)?.id.startsWith('folder:m:')).toBe(true)
    const left = logger.lines.filter((line) =>
      line.message.includes('left out of the media folder'),
    )
    expect(left).toHaveLength(1)
  })

  it('an unreadable videos root prunes nothing', async () => {
    const { logger, deps } = videoRig()
    const store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(deps, sources({ videoRoots: [ROOT] }))
    const before = new Set((await store.queryItems({})).map((item) => item.id))
    expect(before.size).toBe(5)
    const partial = {
      ...deps,
      walk: async () => ({
        files: [{ path: `${ROOT}/loose.mp4` }],
        complete: false,
        unreadable: [{ dir: `${ROOT}/Chan`, reason: 'EACCES' }],
      }),
    }
    await scanLibrary(partial, sources({ videoRoots: [ROOT] }))
    const after = new Set((await store.queryItems({})).map((item) => item.id))
    for (const id of before) expect(after.has(id)).toBe(true)
    expect(logger.lines.some((line) => line.message.includes('folder not readable'))).toBe(true)
  })

  describe('the same channel saved in two places', () => {
    const A = '/mnt/videos'
    const B = '/mnt/more'

    /** A walk over a fixed file list; every file is stat-able. */
    function rigOf(paths: readonly string[]) {
      const logger = recordingLogger()
      const rig = scanRig(real.db, logger)
      for (const path of paths) rig.files.set(path, { size: 10, mtimeMs: 5_000 })
      const walk = async (root: string) => ({
        files: paths.filter((path) => path.startsWith(`${root}/`)).map((path) => ({ path })),
        complete: true,
        unreadable: [],
      })
      return { logger, deps: { ...rig.deps, walk }, rig }
    }
    const albums = async (store: LibraryStore) => store.queryItems({ where: { kind: 'album' } })

    it('is one album with the videos of both roots, titled as the first root spells it', async () => {
      const { logger, deps } = rigOf([`${A}/Chan/a.mp4`, `${B}/CHAN/b.mp4`, `${B}/Other/c.mp4`])
      const store = new LibraryStore(real.db, logger)
      await store.init()
      await scanLibrary(deps, sources({ videoRoots: [A, B] }))
      const found = await albums(store)
      expect(found.map((album) => album.title).toSorted()).toEqual(['Chan', 'Other'])
      const chan = found.find((album) => album.title === 'Chan')
      const kids = (await store.queryItems({ where: { kind: 'video' } })).filter(
        (video) => video.parentId === chan?.id,
      )
      expect(kids.map((video) => video.filePath).toSorted()).toEqual(
        [`${A}/Chan/a.mp4`, `${B}/CHAN/b.mp4`].toSorted(),
      )
      const merged = logger.lines.filter((line) => line.message.includes('albums merged'))
      expect(merged).toHaveLength(1)
      expect(merged[0]?.level).toBe('info')
    })

    it('takes the title from the first root listed, whatever the walk order', async () => {
      const { logger, deps } = rigOf([`${A}/chan/a.mp4`, `${B}/Chan/b.mp4`])
      const store = new LibraryStore(real.db, logger)
      await store.init()
      await scanLibrary(deps, sources({ videoRoots: [B, A] }))
      expect((await albums(store)).map((album) => album.title)).toEqual(['Chan'])
    })

    it('merges case, spacing and Unicode-form variants, and keeps different names apart', async () => {
      const { logger, deps } = rigOf([
        `${A}/My  Chan/a.mp4`,
        `${B}/my chan /b.mp4`,
        `${B}/Cafe\u0301/c.mp4`,
        `${A}/Caf\u00e9/d.mp4`,
        `${B}/My Channel/e.mp4`,
      ])
      const store = new LibraryStore(real.db, logger)
      await store.init()
      await scanLibrary(deps, sources({ videoRoots: [A, B] }))
      expect(await albums(store)).toHaveLength(3)
    })

    /** The state before merging existed: one album per folder, the first root's one the NEWER. */
    async function seedTwoAlbums(
      store: LibraryStore,
      deps: Parameters<typeof scanLibrary>[0],
      files: readonly string[],
      addedAt: { readonly first: number; readonly second: number },
    ) {
      await scanLibrary({ ...deps, now: () => addedAt.first }, sources({ videoRoots: [A] }))
      const [firstAlbum] = await albums(store)
      const secondId = itemId('folder', 'a', hashKey(`${B}/Chan`))
      const secondVideoId = itemId('folder', 'v', hashKey(files[1] ?? ''))
      const rows = await queryAll(real.db, ITEMS, 'id')
      const video = rows.find((row) => row['filePath'] === files[0])
      await real.db.upsertMany(
        ITEMS,
        ['id'],
        [
          { ...firstAlbum, addedAt: addedAt.first, recentAt: addedAt.first },
          {
            ...firstAlbum,
            id: secondId,
            addedAt: addedAt.second,
            recentAt: 9_000,
          },
          {
            ...video,
            id: secondVideoId,
            parentId: secondId,
            filePath: files[1],
            addedAt: addedAt.second,
          },
        ],
      )
      return { firstId: firstAlbum?.id ?? '', secondId, secondVideoId }
    }

    it("upgrade: the OLDER of two existing rows survives (not the first root's), keeping watch state and recency", async () => {
      const files = [`${A}/Chan/a.mp4`, `${B}/Chan/b.mp4`]
      const { logger, deps } = rigOf(files)
      const store = new LibraryStore(real.db, logger)
      await store.init()
      const ids = await seedTwoAlbums(store, deps, files, {
        first: 5_000,
        second: 1_000,
      })
      await store.setProgress('ann', {
        itemId: ids.secondVideoId,
        positionMs: 5_000,
        durationMs: 60_000,
        updatedAt: 3_000,
      })
      const newIds: string[] = []
      await scanLibrary(
        {
          ...deps,
          now: () => 8_000,
          onInserted: (list) => newIds.push(...list),
        },
        sources({ videoRoots: [A, B] }),
      )
      const after = await albums(store)
      expect(after.map((album) => album.id)).toEqual([ids.secondId])
      expect(after[0]?.addedAt).toBe(1_000)
      expect(after[0]?.recentAt).toBe(9_000)
      const kids = (await store.queryItems({ where: { kind: 'video' } })).filter(
        (item) => item.parentId === ids.secondId,
      )
      expect(kids).toHaveLength(2)
      expect((await store.getProgress('ann', ids.secondVideoId))?.positionMs).toBe(5_000)
      expect(newIds).toEqual([])
    })

    it('equal addedAt: the lowest id survives, and the same one on the next scan', async () => {
      const files = [`${A}/Chan/a.mp4`, `${B}/Chan/b.mp4`]
      const { logger, deps } = rigOf(files)
      const store = new LibraryStore(real.db, logger)
      await store.init()
      const ids = await seedTwoAlbums(store, deps, files, {
        first: 1_000,
        second: 1_000,
      })
      const lowest = [ids.firstId, ids.secondId].toSorted()[0]
      for (const now of [8_000, 9_000]) {
        await scanLibrary({ ...deps, now: () => now }, sources({ videoRoots: [A, B] }))
        expect((await albums(store)).map((album) => album.id)).toEqual([lowest])
      }
    })

    it('the first root folder disappearing keeps the id and takes the next root spelling', async () => {
      const files = [`${A}/Chan/a.mp4`, `${B}/CHAN/b.mp4`]
      const first = rigOf(files)
      const store = new LibraryStore(real.db, first.logger)
      await store.init()
      await scanLibrary(first.deps, sources({ videoRoots: [A, B] }))
      const [before] = await albums(store)
      expect(before?.title).toBe('Chan')
      const later = rigOf([files[1] ?? ''])
      const newIds: string[] = []
      await scanLibrary(
        { ...later.deps, onInserted: (list) => newIds.push(...list) },
        sources({ videoRoots: [A, B] }),
      )
      const after = await albums(store)
      expect(after.map((album) => album.id)).toEqual([before?.id])
      expect(after[0]?.title).toBe('CHAN')
      expect(newIds).toEqual([])
    })

    it('overlapping roots: one warn, each file once, no empty album', async () => {
      const files = [`${A}/Chan/a.mp4`, `${A}/Chan/b.mp4`]
      const { logger, deps } = rigOf(files)
      const store = new LibraryStore(real.db, logger)
      await store.init()
      await scanLibrary(deps, sources({ videoRoots: [A, `${A}/Chan`] }))
      const found = await albums(store)
      expect(found.map((album) => album.title)).toEqual(['Chan'])
      const videos = await store.queryItems({ where: { kind: 'video' } })
      expect(videos).toHaveLength(2)
      expect(videos.every((video) => video.parentId === found[0]?.id)).toBe(true)
      const warns = logger.lines.filter((line) => line.message.includes('video folders overlap'))
      expect(warns).toHaveLength(1)
      expect(warns[0]?.level).toBe('warn')
    })

    it('removing one folder removes only its videos, and the album stays', async () => {
      const files = [`${A}/Chan/a.mp4`, `${B}/Chan/b.mp4`]
      const first = rigOf(files)
      const store = new LibraryStore(real.db, first.logger)
      await store.init()
      await scanLibrary(first.deps, sources({ videoRoots: [A, B] }))
      const [before] = await albums(store)
      const later = rigOf([files[1] ?? ''])
      await scanLibrary(later.deps, sources({ videoRoots: [A, B] }))
      const after = await albums(store)
      expect(after.map((album) => album.id)).toEqual([before?.id])
      const videos = await store.queryItems({ where: { kind: 'video' } })
      expect(videos.map((video) => video.filePath)).toEqual([files[1]])
      expect(videos[0]?.parentId).toBe(before?.id)
    })
  })
})
