import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { scanLibrary } from '../scanner.js'
import { MediaLibrarySettingsSchema } from '../settings.js'
import {
  buildTrickplayVtt,
  createFfmpegTrickplayGenerator,
  TRICKPLAY_MAX_ATTEMPTS,
  TRICKPLAY_RETRY_MS,
  type TrickplayDeps,
  type TrickplayJob,
  TrickplayService,
  type TrickplaySource,
  tileHeightOf,
  trickplayArgs,
} from '../trickplay.js'
import { createTrickplayPlaneHandler } from '../trickplay-plane.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, type RealDb, recordingLogger } from './helpers.js'

const ITEM = 'arr-movies:m:7'
const BASE = '/addon/media-library/trickplay/arr-movies:m:7'

function source(overrides: Partial<TrickplaySource> = {}): TrickplaySource {
  return {
    itemId: ITEM,
    path: '/library/movie.mkv',
    sizeBytes: 1000,
    mtimeMs: 5000,
    durationMs: 2_500_000,
    width: 1920,
    height: 1080,
    ...overrides,
  }
}

describe('the WebVTT index', () => {
  it('points each cue at its tile; the grid wraps at 10 and a new sheet starts at 100 tiles', () => {
    const vtt = buildTrickplayVtt(1015, 180)
    expect(vtt.startsWith('WEBVTT\n')).toBe(true)
    expect(vtt).toContain('00:00:00.000 --> 00:00:10.000\nsprite-0.jpg#xywh=0,0,320,180')
    expect(vtt).toContain('00:01:30.000 --> 00:01:40.000\nsprite-0.jpg#xywh=2880,0,320,180')
    expect(vtt).toContain('00:01:40.000 --> 00:01:50.000\nsprite-0.jpg#xywh=0,180,320,180')
    expect(vtt).toContain('sprite-0.jpg#xywh=2880,1620,320,180')
    expect(vtt).toContain('00:16:40.000 --> 00:16:50.000\nsprite-1.jpg#xywh=0,0,320,180')
    // The last cue ends at the end of the film, not a full interval later.
    expect(vtt).toContain('00:16:50.000 --> 00:16:55.000')
    expect(vtt).toContain('sprite-1.jpg#xywh=320,0,320,180')
    expect(vtt).not.toContain('sprite-1.jpg#xywh=640')
  })

  it('tile height follows the picture, even', () => {
    expect(tileHeightOf(1920, 1080)).toBe(180)
    expect(tileHeightOf(1920, 800)).toBe(134)
  })

  it('the ffmpeg arguments sample, scale, tile and write numbered sheets', () => {
    const args = trickplayArgs({
      inputPath: '/m/a.mkv',
      outDir: '/out',
      tileHeight: 180,
    })
    expect(args).toContain('fps=1/10,scale=320:180,tile=10x10')
    expect(args).toContain('file:/m/a.mkv')
    expect(args.at(-1)).toBe('/out/sprite-%d.jpg')
  })
})

describe('the trickplay cache', () => {
  let dir: string
  let clock: number
  const logger = recordingLogger()
  let calls: TrickplayJob[]
  let failWith: string | null
  let concurrent: number
  let peak: number
  let on: boolean

  const deps = (): TrickplayDeps => ({
    cacheDir: dir,
    enabled: () => on,
    inRoots: async () => true,
    logger,
    now: () => clock,
    generate: async (job) => {
      calls.push(job)
      concurrent += 1
      peak = Math.max(peak, concurrent)
      await new Promise((done) => setTimeout(done, 5))
      concurrent -= 1
      if (failWith !== null) throw new Error(failWith)
      writeFileSync(join(job.outDir, 'sprite-0.jpg'), 'jpeg')
    },
  })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-trickplay-'))
    clock = 1_000_000
    calls = []
    failWith = null
    concurrent = 0
    peak = 0
    on = true
    logger.lines.length = 0
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('a backlog file waits for a closed gate while an urgent one is generated at once', async () => {
    let open = false
    const gate = {
      backlogVerdict: () =>
        open
          ? { open: true as const }
          : { open: false as const, reason: 'outside-window' as const },
    }
    const cache = new TrickplayService({ ...deps(), gate })
    const old = source({ itemId: 'arr-movies:m:1', path: '/library/old.mkv' })
    const fresh = source({ itemId: 'arr-movies:m:2', path: '/library/new.mkv' })
    await cache.request(old, `${BASE}-old`, 'backlog')
    await cache.request(fresh, `${BASE}-new`, 'urgent')
    await cache.settled()
    expect(calls.map((call) => call.inputPath)).toEqual(['/library/new.mkv'])
    open = true
    await cache.request(old, `${BASE}-old`, 'urgent')
    await cache.settled()
    expect(calls.map((call) => call.inputPath)).toEqual(['/library/new.mkv', '/library/old.mkv'])
    cache.dispose()
  })

  it('answers pending, generates in the background, then answers ready with the index path', async () => {
    const cache = new TrickplayService(deps())
    expect(await cache.request(source(), BASE)).toEqual({
      status: 'pending',
      path: null,
    })
    await cache.settled()
    expect(await cache.request(source(), BASE)).toEqual({
      status: 'ready',
      path: `${BASE}/index.vtt`,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.tileHeight).toBe(180)
    const vtt = await cache.fileFor(source(), 'index.vtt')
    expect(vtt === null ? '' : await readFile(vtt, 'utf8')).toContain(
      'sprite-0.jpg#xywh=0,0,320,180',
    )
    expect(await cache.fileFor(source(), 'sprite-0.jpg')).not.toBeNull()
    expect(await cache.fileFor(source(), '../x')).toBeNull()
    expect(
      logger.lines.some(
        (line) => line.message === 'trickplay generated' && line.tags['itemId'] === ITEM,
      ),
    ).toBe(true)
  })

  it('writes nothing outside the cache dir and nothing next to the media', async () => {
    const cache = new TrickplayService(deps())
    await cache.request(source(), BASE)
    await cache.settled()
    for (const job of calls) expect(job.outDir.startsWith(dir)).toBe(true)
  })

  it('a changed file (size or mtime) is generated anew and the old cache goes away', async () => {
    const cache = new TrickplayService(deps())
    await cache.request(source(), BASE)
    await cache.settled()
    const changed = source({ mtimeMs: 9999 })
    expect((await cache.request(changed, BASE)).status).toBe('pending')
    await cache.settled()
    expect((await cache.request(changed, BASE)).status).toBe('ready')
    expect(calls).toHaveLength(2)
    expect(await cache.fileFor(source(), 'index.vtt')).toBeNull()
    expect(readdirSync(join(dir, 'arr-movies_m_7'))).toEqual(['1000-9999'])
  })

  it('runs one ffmpeg at a time, and a repeat request for a queued file queues nothing more', async () => {
    const cache = new TrickplayService(deps())
    await cache.request(source(), BASE)
    await cache.request(source(), BASE)
    await cache.request(source({ itemId: 'arr-movies:m:8' }), BASE)
    await cache.request(source({ itemId: 'arr-movies:m:9' }), BASE)
    await cache.settled()
    expect(calls).toHaveLength(3)
    expect(peak).toBe(1)
  })

  it('a failed run is recorded and not retried in a tight loop; it is retried later, a bounded number of times', async () => {
    failWith = 'ffmpeg exploded'
    const cache = new TrickplayService(deps())
    await cache.request(source(), BASE)
    await cache.settled()
    expect(calls).toHaveLength(1)
    expect(await cache.request(source(), BASE)).toEqual({
      status: 'failed',
      path: null,
    })
    await cache.settled()
    expect(calls).toHaveLength(1)
    expect(logger.lines.find((line) => line.message === 'trickplay failed')?.tags['itemId']).toBe(
      ITEM,
    )
    for (let attempt = 2; attempt <= TRICKPLAY_MAX_ATTEMPTS; attempt += 1) {
      clock += TRICKPLAY_RETRY_MS + 1
      expect((await cache.request(source(), BASE)).status).toBe('pending')
      await cache.settled()
      expect(calls).toHaveLength(attempt)
    }
    clock += TRICKPLAY_RETRY_MS * 10
    expect((await cache.request(source(), BASE)).status).toBe('failed')
    await cache.settled()
    expect(calls).toHaveLength(TRICKPLAY_MAX_ATTEMPTS)
  })

  it('a branch that skips says why: no duration, too short, no picture size, disabled, outside the roots', async () => {
    const cache = new TrickplayService(deps())
    expect((await cache.request(source({ durationMs: null }), BASE)).status).toBe('skipped')
    expect((await cache.request(source({ durationMs: 10_000 }), BASE)).status).toBe('skipped')
    expect((await cache.request(source({ width: null }), BASE)).status).toBe('skipped')
    const reasons = logger.lines.map((line) => line.message)
    expect(reasons.filter((message) => message === 'trickplay not generated')).toHaveLength(3)
    on = false
    expect(await cache.request(source(), BASE)).toEqual({
      status: 'disabled',
      path: null,
    })
    on = true
    const outside = new TrickplayService({
      ...deps(),
      inRoots: async () => false,
    })
    await outside.request(source(), BASE)
    await outside.settled()
    expect(calls).toHaveLength(0)
    expect(
      logger.lines.some(
        (line) => line.message === 'trickplay skipped' && line.tags['itemId'] === ITEM,
      ),
    ).toBe(true)
  })

  it('a file outside the roots is skipped once and not queued again by later requests', async () => {
    const outside = new TrickplayService({ ...deps(), inRoots: async () => false })
    await outside.request(source(), BASE)
    await outside.settled()
    expect((await outside.request(source(), BASE)).status).toBe('skipped')
    await outside.settled()
    expect(logger.lines.filter((line) => line.message === 'trickplay skipped')).toHaveLength(1)
  })

  it('a failure record that cannot be written is logged and the queue keeps going', async () => {
    failWith = 'ffmpeg exploded'
    // The item folder is a plain file, so recording a failure under it throws.
    writeFileSync(join(dir, 'arr-movies_m_7'), 'not a folder')
    const cache = new TrickplayService(deps())
    await cache.request(source(), BASE)
    await cache.request(source({ itemId: 'arr-movies:m:8' }), BASE)
    await cache.settled()
    // Item 7 never reaches ffmpeg (its folder is a file); item 8 behind it still runs.
    expect(calls).toHaveLength(1)
    expect(
      logger.lines.some(
        (line) =>
          line.message === 'trickplay failure could not be recorded' &&
          line.tags['itemId'] === ITEM,
      ),
    ).toBe(true)
    failWith = null
    expect((await cache.request(source({ itemId: 'arr-movies:m:9' }), BASE)).status).toBe('pending')
    await cache.settled()
    expect(calls).toHaveLength(2)
  })

  it('a run that writes no sprite sheet is a failure, not a ready cache', async () => {
    const empty = new TrickplayService({ ...deps(), generate: async () => {} })
    await empty.request(source(), BASE)
    await empty.settled()
    expect((await empty.request(source(), BASE)).status).toBe('failed')
  })
})

describe('the trickplay plane', () => {
  let dir: string
  let server: Server
  let base: string
  const logger = recordingLogger()
  let ready: boolean

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-trickplay-plane-'))
    const root = join(dir, 'library')
    mkdirSync(root)
    writeFileSync(join(root, 'movie.mkv'), 'x')
    writeFileSync(join(dir, 'outside.mkv'), 'x')
    symlinkSync(join(dir, 'outside.mkv'), join(root, 'link.mkv'))
    const cacheFile = join(dir, 'cache')
    mkdirSync(cacheFile)
    writeFileSync(join(cacheFile, 'index.vtt'), 'WEBVTT\n')
    writeFileSync(join(cacheFile, 'sprite-0.jpg'), 'jpegbytes')
    ready = true
    logger.lines.length = 0
    const handler = createTrickplayPlaneHandler({
      source: async (id) =>
        id === ITEM
          ? source({ path: join(root, 'movie.mkv') })
          : id === 'arr-movies:m:8'
            ? source({ itemId: id, path: join(root, 'link.mkv') })
            : null,
      cache: {
        fileFor: async (_source, name) =>
          ready && existsSync(join(cacheFile, name)) ? join(cacheFile, name) : null,
      },
      roots: async () => [root],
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
    rmSync(dir, { recursive: true, force: true })
  })

  const reasonOf = (): unknown => logger.lines.at(-1)?.message

  it('serves the index as WebVTT and a sprite as JPEG', async () => {
    const vtt = await fetch(`${base}/${ITEM}/index.vtt`)
    expect(vtt.status).toBe(200)
    expect(vtt.headers.get('content-type')).toContain('text/vtt')
    expect(await vtt.text()).toBe('WEBVTT\n')
    const sprite = await fetch(`${base}/${ITEM}/sprite-0.jpg`)
    expect(sprite.status).toBe(200)
    expect(sprite.headers.get('content-type')).toBe('image/jpeg')
    expect(await sprite.text()).toBe('jpegbytes')
    expect((await fetch(`${base}/${ITEM}/sprite-0.jpg`, { method: 'HEAD' })).status).toBe(200)
    expect((await fetch(`${base}/${ITEM}/index.vtt`, { method: 'POST' })).status).toBe(405)
  })

  it('refuses each bad ask with its own reason', async () => {
    expect((await fetch(`${base}/nope/index.vtt`)).status).toBe(404)
    expect(logger.lines.at(-1)?.message).toContain('not an item id')
    expect((await fetch(`${base}/${ITEM}/..%2Fsecret`)).status).toBe(404)
    expect(logger.lines.at(-1)?.message).toContain('not a trickplay file')
    expect((await fetch(`${base}/${ITEM}/sprite-x.jpg`)).status).toBe(404)
    expect((await fetch(`${base}/arr-movies:m:99/index.vtt`)).status).toBe(404)
    expect(logger.lines.at(-1)?.message).toContain('has no file')
    expect((await fetch(`${base}/arr-movies:m:8/index.vtt`)).status).toBe(404)
    expect(logger.lines.at(-1)?.message).toContain('outside the library roots')
    ready = false
    expect((await fetch(`${base}/${ITEM}/index.vtt`)).status).toBe(404)
    expect(reasonOf()).toContain('not generated yet')
  })
})

describe('getItem and the setting', () => {
  let real: RealDb
  const logger = recordingLogger()
  beforeEach(async () => {
    real = await openRealDb()
  })
  afterEach(() => real.close())

  it('carries the trickplay answer of the file, with the index path when ready; null for an item with no file', async () => {
    const requests: TrickplaySource[] = []
    const store = new LibraryStore(real.db, logger, undefined, undefined, undefined, {
      request: async (found, basePath) => {
        requests.push(found)
        return { status: 'ready', path: `${basePath}/index.vtt` }
      },
    })
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
    const detail = await store.getItem('ann', 'arr-movies:m:7')
    expect(detail?.trickplay).toEqual({
      status: 'ready',
      path: '/addon/media-library/trickplay/arr-movies:m:7/index.vtt',
    })
    expect(requests[0]).toMatchObject({
      itemId: 'arr-movies:m:7',
      width: 1920,
      height: 1080,
    })
    expect(requests[0]?.durationMs).toBeGreaterThan(0)
    expect(await store.trickplaySource('ann', 'arr-movies:m:7')).toEqual(requests[0])
    expect(await store.trickplaySource('ann', 'arr-movies:m:404')).toBeNull()
  })

  it('is on by default', () => {
    expect(MediaLibrarySettingsSchema.parse({}).trickplay).toBe(true)
  })
})

const HAS_FFMPEG = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

describe.skipIf(!HAS_FFMPEG)('the real ffmpeg', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-trickplay-ffmpeg-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('turns a 1250 s clip into two sprite sheets whose cues index real tiles', async () => {
    const video = join(dir, 'clip.mp4')
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=d=1250:s=640x360:r=1',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '1',
        video,
      ],
      { stdio: 'ignore' },
    )
    const cache = join(dir, 'cache')
    const service = new TrickplayService({
      cacheDir: cache,
      generate: createFfmpegTrickplayGenerator('ffmpeg'),
      enabled: () => true,
      inRoots: async () => true,
      logger: recordingLogger(),
      now: () => Date.now(),
    })
    const clip = source({
      path: video,
      durationMs: 1_250_000,
      width: 640,
      height: 360,
    })
    await service.request(clip, BASE)
    await service.settled()
    expect((await service.request(clip, BASE)).status).toBe('ready')
    expect(await service.fileFor(clip, 'sprite-0.jpg')).not.toBeNull()
    expect(await service.fileFor(clip, 'sprite-1.jpg')).not.toBeNull()
    expect(await service.fileFor(clip, 'sprite-2.jpg')).toBeNull()
    const sheet = await readFile((await service.fileFor(clip, 'sprite-0.jpg')) ?? '')
    expect(sheet.subarray(0, 2).toString('hex')).toBe('ffd8')
  }, 60_000)
})
