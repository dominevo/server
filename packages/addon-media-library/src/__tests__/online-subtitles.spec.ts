import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSubtitlePlaneHandler } from '../subtitle-plane.js'
import { discoverSubtitles } from '../subtitle-sidecars.js'
import { LibraryStore } from '../library-store.js'
import { createSubtitleService, OnlineSubtitleStore } from '../online-subtitles.js'
import { createOpenSubtitlesClient } from '../opensubtitles.js'
import { type OpenSubtitlesClient, type OpenSubtitlesQuota } from '../opensubtitles.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const ITEM = 'arr-movies:m:7'
const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello\n'

function fakeClient(quota: { value: OpenSubtitlesQuota | null }) {
  const searched: unknown[] = []
  const client: OpenSubtitlesClient = {
    quota: () => quota.value,
    accountState: async () => 'none',
    search: async (query) => {
      searched.push(query)
      return []
    },
    download: async () => {
      quota.value = { remaining: 19, resetAt: 1_800_000_000_000 }
      return { content: SRT }
    },
  }
  return { client, searched }
}

describe('online subtitles', () => {
  let real: RealDb
  let dir: string
  const logger = recordingLogger()
  beforeEach(async () => {
    real = await openRealDb()
    dir = mkdtempSync(join(tmpdir(), 'dominevo-onlinesubs-'))
  })
  afterEach(() => {
    real.close()
    rmSync(dir, { recursive: true, force: true })
  })

  async function rig() {
    // The media folder lists nothing: only the online store can supply a sidecar.
    const store = new LibraryStore(real.db, logger, undefined, undefined, async () => new Map())
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    const online = new OnlineSubtitleStore(dir)
    store.attachOnlineSubtitles(online)
    const quota: { value: OpenSubtitlesQuota | null } = { value: null }
    const { client, searched } = fakeClient(quota)
    const service = createSubtitleService({
      lookup: (userId, id) => store.subtitleLookup(userId, id),
      client,
      store: online,
      configured: true,
      logger,
      hash: async () => 'abcdef0123456789',
    })
    return { store, service, searched }
  }

  it('a fetched subtitle is a sidecar the existing lister returns, and getItem exposes it', async () => {
    const { store, service } = await rig()
    expect(await store.subtitleSidecars('ann', ITEM)).toEqual([])
    const track = await service.fetch('ann', ITEM, 777, 'en')
    const listed = await store.subtitleSidecars('ann', ITEM)
    expect(listed.map((sidecar) => sidecar.id)).toEqual([track.id])
    expect(listed[0]).toMatchObject({ language: 'en', format: 'srt' })
    expect(track.path).toBe(`/addon/media-library/subtitle/${ITEM}/${track.id}`)
    const detail = await store.getItem('ann', ITEM)
    expect(detail?.externalSubtitles.map((subtitle) => subtitle.id)).toEqual([track.id])
  })

  it('search asks with the ids of the item and the moviehash of its file', async () => {
    const { service, searched } = await rig()
    await service.search('ann', ITEM, 'en')
    expect(searched).toEqual([
      expect.objectContaining({
        kind: 'movie',
        language: 'en',
        moviehash: 'abcdef0123456789',
      }),
    ])
  })

  it('the quota is unknown before a download and read from its answer after', async () => {
    const { service } = await rig()
    expect(await service.quota()).toEqual({
      configured: true,
      account: 'none',
      remaining: null,
      resetAt: null,
    })
    await service.fetch('ann', ITEM, 1)
    expect(await service.quota()).toEqual({
      configured: true,
      account: 'none',
      remaining: 19,
      resetAt: 1_800_000_000_000,
    })
  })

  it('an unknown item is refused before anything is requested', async () => {
    const { service, searched } = await rig()
    await expect(service.search('ann', 'nope', 'en')).rejects.toMatchObject({ code: 'not-found' })
    expect(searched).toEqual([])
  })

  // The recording logger keeps no meta: this one keeps the whole call.
  function wideLogger() {
    const lines: { level: string; message: string; tags: unknown; meta: unknown }[] = []
    const write =
      (level: string) =>
      (message: string, extras?: { tags?: unknown; meta?: unknown }): void => {
        lines.push({ level, message, tags: extras?.tags, meta: extras?.meta })
      }
    const logger = {
      lines,
      debug: write('debug'),
      info: write('info'),
      warn: write('warn'),
      error: write('error'),
      child: () => logger,
      withTags: () => logger,
    }
    return logger
  }

  function serviceOver(
    store: LibraryStore,
    online: OnlineSubtitleStore,
    client: OpenSubtitlesClient,
    log: ReturnType<typeof wideLogger>,
  ) {
    return createSubtitleService({
      lookup: (userId, id) => store.subtitleLookup(userId, id),
      client,
      store: online,
      configured: true,
      logger: log,
      hash: async () => null,
    })
  }

  async function storeWithItem(listing: ReadonlyMap<string, string> = new Map()) {
    const store = new LibraryStore(real.db, logger, undefined, undefined, async () => listing)
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    return store
  }

  it('a failure after the download is logged with the item and typed save-failed', async () => {
    const store = await storeWithItem()
    const blocker = join(dir, 'a-file')
    writeFileSync(blocker, 'x')
    const online = new OnlineSubtitleStore(blocker) // a file where the folder should be: mkdir fails
    const log = wideLogger()
    const { client } = fakeClient({ value: null })
    const service = serviceOver(store, online, client, log)
    await expect(service.fetch('ann', ITEM, 5, 'en')).rejects.toMatchObject({ code: 'save-failed' })
    expect(log.lines).toContainEqual(
      expect.objectContaining({
        level: 'error',
        tags: { itemId: ITEM },
        meta: expect.objectContaining({ reason: 'save-failed' }),
      }),
    )
  })

  it('a file with no cue is logged and nothing is saved', async () => {
    const store = await storeWithItem()
    const online = new OnlineSubtitleStore(dir)
    store.attachOnlineSubtitles(online)
    const log = wideLogger()
    const client: OpenSubtitlesClient = {
      quota: () => null,
      accountState: async () => 'none',
      search: async () => [],
      download: async () => ({ content: 'this is not a subtitle' }),
    }
    await expect(
      serviceOver(store, online, client, log).fetch('ann', ITEM, 5, 'en'),
    ).rejects.toMatchObject({ code: 'not-found' })
    expect(log.lines).toContainEqual(
      expect.objectContaining({
        tags: { itemId: ITEM },
        meta: expect.objectContaining({ reason: 'no-cues' }),
      }),
    )
    expect(await store.subtitleSidecars('ann', ITEM)).toEqual([])
    expect(readdirSync(dir)).toEqual([])
  })

  it('an item with no file is refused before the download, and logged', async () => {
    const log = wideLogger()
    let downloads = 0
    const client: OpenSubtitlesClient = {
      quota: () => null,
      accountState: async () => 'none',
      search: async () => [],
      download: async () => {
        downloads += 1
        return { content: SRT }
      },
    }
    const service = createSubtitleService({
      lookup: async () => ({
        kind: 'movie',
        tmdbId: 1,
        imdbId: null,
        seasonNumber: null,
        episodeNumber: null,
        filePath: null,
      }),
      client,
      store: new OnlineSubtitleStore(dir),
      configured: true,
      logger: log,
    })
    await expect(service.fetch('ann', 'x', 1)).rejects.toMatchObject({ code: 'not-found' })
    expect(downloads).toBe(0)
    expect(log.lines).toContainEqual(
      expect.objectContaining({
        tags: { itemId: 'x' },
        meta: expect.objectContaining({ reason: 'no-file' }),
      }),
    )
  })

  it('a hostile language degrades to no language segment and stays inside the store', async () => {
    const { store, service } = await rig()
    for (const hostile of ['../x', 'en/../../etc', 'e n', '']) {
      const track = await service.fetch('ann', ITEM, 9, hostile)
      expect(track.language).toBeNull()
    }
    const listed = await store.subtitleSidecars('ann', ITEM)
    for (const sidecar of listed) expect(sidecar.filePath.startsWith(dir)).toBe(true)
  })

  it('a build without the key is not-configured (the real client, nothing requested)', async () => {
    const store = await storeWithItem()
    const online = new OnlineSubtitleStore(dir)
    const requested: string[] = []
    const client = createOpenSubtitlesClient({
      fetch: async (url) => {
        requested.push(url)
        return Buffer.alloc(0)
      },
      apiKey: null,
      account: async () => null,
      version: '1',
      logger: wideLogger(),
      now: () => 0,
    })
    const service = serviceOver(store, online, client, wideLogger())
    await expect(service.fetch('ann', ITEM, 1, 'en')).rejects.toMatchObject({
      code: 'not-configured',
    })
    await expect(service.search('ann', ITEM, 'en')).rejects.toMatchObject({
      code: 'not-configured',
    })
    expect(requested).toEqual([])
  })

  describe('through the subtitle plane', () => {
    let server: Server
    let base: string
    let videoDir: string
    let online: OnlineSubtitleStore
    let sidecars: () => Promise<ReturnType<typeof discoverSubtitles>>
    let roots: string[]

    beforeEach(async () => {
      videoDir = join(dir, 'library')
      mkdirSync(videoDir)
      writeFileSync(join(videoDir, 'movie.mkv'), 'x')
      writeFileSync(join(videoDir, 'movie.en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nBeside\n')
      online = new OnlineSubtitleStore(join(dir, 'online'))
      // The composition LibraryStore.subtitleSidecars makes: the folder's files, then the online store's.
      sidecars = async () => [
        ...discoverSubtitles(
          join(videoDir, 'movie.mkv'),
          new Map([['movie.en.srt', 'movie.en.srt']]),
        ),
        ...(await online.list(ITEM)),
      ]
      roots = [videoDir, online.dir]
      const handler = createSubtitlePlaneHandler({
        sidecars: async (id) => (id === ITEM ? sidecars() : null),
        roots: async () => roots,
        logger,
      })
      server = createServer((req, res) => void handler(req, res, 'ann'))
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
      const address = server.address()
      base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
    })
    afterEach(async () => {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
    })

    it('serves an online file as WebVTT through the new root, and the one beside the video as before', async () => {
      const saved = await online.save(ITEM, { fileId: 3, language: 'it', content: SRT })
      const listed = await sidecars()
      expect(listed).toHaveLength(2)
      const beside = listed.find((s) => s.filePath.startsWith(videoDir))
      expect(beside?.language).toBe('en')
      const online1 = await fetch(`${base}/${ITEM}/${saved.id}`)
      expect(online1.status).toBe(200)
      expect(await online1.text()).toContain('00:00:01.000 --> 00:00:02.000')
      const old = await fetch(`${base}/${ITEM}/${beside?.id}`)
      expect(old.status).toBe(200)
      expect(await old.text()).toContain('Beside')
    })

    it('refuses an online file when its folder is not a root', async () => {
      const saved = await online.save(ITEM, { fileId: 3, language: 'it', content: SRT })
      roots = [videoDir] // the wiring forgot the new root
      expect((await fetch(`${base}/${ITEM}/${saved.id}`)).status).toBe(404)
    })

    it('lists both through the one lister, the beside one unchanged', async () => {
      const store = await storeWithItem(
        new Map([
          ['gamma.mkv', 'gamma.mkv'],
          ['gamma.en.srt', 'gamma.en.srt'],
        ]),
      )
      const alone = await store.subtitleSidecars('ann', ITEM)
      store.attachOnlineSubtitles(online)
      await online.save(ITEM, { fileId: 3, language: 'it', content: SRT })
      const both = await store.subtitleSidecars('ann', ITEM)
      expect(both).toHaveLength(2)
      expect(both[0]).toEqual(alone[0])
    })
  })
})
