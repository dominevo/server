import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore, WatchlistKindError } from '../library-store.js'
import type { MetadataProvider } from '../metadata.js'
import { scanLibrary } from '../scanner.js'
import type { ResolvedSources } from '../settings.js'
import { scanRig } from './fixtures.js'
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
  function spyProvider(): { readonly provider: MetadataProvider; readonly asked: string[] } {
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
    const target = await store.queryItems({ where: { id: entry?.targetEpisode?.itemId ?? '' } })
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
    expect((await store.listWatchlist('ann')).total).toBe(0)
  })

  it('does not search subtitles online for a video or an album, and logs the skip; a movie still does', async () => {
    const { logger, deps } = videoRig()
    const store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(deps, sources({ folderRoots: ['/mnt/lib'], videoRoots: [ROOT] }))
    for (const kind of ['album', 'video'] as const) {
      const [row] = await store.queryItems({ where: { kind } })
      expect(await store.subtitleLookup(row?.id ?? '')).toBeNull()
    }
    expect(
      logger.lines.filter((line) => line.message.includes('subtitle lookup skipped')),
    ).toHaveLength(2)
    const [movie] = await store.queryItems({ where: { kind: 'movie' } })
    expect((await store.subtitleLookup(movie?.id ?? ''))?.kind).toBe('movie')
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
})
