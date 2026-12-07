import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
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
})
