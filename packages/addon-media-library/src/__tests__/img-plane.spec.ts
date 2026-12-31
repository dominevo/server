import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ImageSource } from '../image-source.js'
import {
  type ImagePlaneDeps,
  coverUrl,
  createImageLoader,
  createImagePlaneHandler,
  httpImageFetch,
  httpRemoteFetch,
} from '../img-plane.js'
import type { ArrSourceSettings } from '../settings.js'
import { recordingLogger } from './helpers.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const FRAME = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 9, 9, 9, 9])
const REMOTE_OK = 'https://artworks.example.com/banners/ok.jpg'
const REMOTE_BAD = 'https://artworks.example.com/banners/bad.jpg'
const ARR: ArrSourceSettings = {
  baseUrl: 'http://sonarr.test',
  apiKey: 'SECRET-KEY',
  pathFrom: '',
  pathTo: '',
}

describe('image plane', () => {
  let dir: string
  const logger = recordingLogger()
  const fetched: { url: string; key: string }[] = []
  const remoteFetched: string[] = []
  const grabbed: { filePath: string; durationMs: number | null }[] = []
  let base = ''
  let close: () => Promise<void> = async () => {}
  let clock = 0
  let grabDelayMs = 0
  let running = 0
  let peak = 0

  const makeDeps = (): ImagePlaneDeps => ({
    source: async (id, which) => {
      if (which !== 'poster') return []
      const frame = (filePath: string): ImageSource => ({
        kind: 'frame',
        filePath,
        durationMs: 600_000,
      })
      switch (id) {
        case 'arr-series:s:1':
          return [{ kind: 'arr', path: '/MediaCover/1/poster.jpg', sourceId: 'arr-series' }]
        case 'arr-series:e:abs':
          return [
            {
              kind: 'arr',
              path: 'http://sonarr.test/MediaCover/1/abs-720.jpg',
              sourceId: 'arr-series',
            },
          ]
        case 'arr-series:e:evil':
          return [{ kind: 'arr', path: 'http://evil.test/x.jpg', sourceId: 'arr-series' }]
        case 'arr-series:e:101':
          return [{ kind: 'arr', path: '/MediaCover/1/101-720.jpg', sourceId: 'arr-series' }]
        case 'dir:e:1':
          return [frame('/tv/a.mkv')]
        case 'dir:e:2':
          return [frame('/tv/bad.mkv')]
        case 'dir:e:3':
          return [{ kind: 'remote', url: REMOTE_OK }, frame('/tv/a.mkv')]
        case 'dir:e:4':
          return [{ kind: 'remote', url: REMOTE_BAD }, frame('/tv/c.mkv')]
        default:
          return id.startsWith('dir:e:2') && id.length > 7 ? [frame(`/tv/${id}.mkv`)] : []
      }
    },
    fetchRemote: async (url) => {
      remoteFetched.push(url)
      if (url === REMOTE_BAD) throw new Error('HTTP 404')
      return JPEG
    },
    arrSource: async (sourceId) => (sourceId === 'arr-series' ? ARR : null),
    cacheDir: join(dir, 'cache'),
    fetchImage: async (url, key) => {
      fetched.push({ url, key })
      return JPEG
    },
    grabFrame: async (filePath, durationMs) => {
      grabbed.push({ filePath, durationMs })
      running += 1
      peak = Math.max(peak, running)
      try {
        if (grabDelayMs > 0) await new Promise((done) => setTimeout(done, grabDelayMs))
        if (filePath.includes('bad')) throw new Error('no frame')
        return FRAME
      } finally {
        running -= 1
      }
    },
    now: () => clock,
    logger,
  })

  const serve = async (deps: ImagePlaneDeps): Promise<string> => {
    const handler = createImagePlaneHandler(deps)
    const server = createServer((req, res) => void handler(req, res, 'ann'))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    const previous = close
    close = async () => {
      await previous()
      await new Promise<void>((done) => server.close(() => done()))
    }
    return `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-img-'))
    fetched.length = 0
    grabbed.length = 0
    remoteFetched.length = 0
    clock = 0
    grabDelayMs = 0
    running = 0
    peak = 0
    close = async () => {}
    base = await serve(makeDeps())
  })
  afterEach(async () => {
    await close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('fetches from the arr once with the key in a header only, then serves from the disk cache', async () => {
    const first = await fetch(`${base}/arr-series:s:1/poster`)
    expect(first.status).toBe(200)
    expect(first.headers.get('content-type')).toBe('image/jpeg')
    expect(Buffer.from(await first.arrayBuffer()).equals(JPEG)).toBe(true)
    await (await fetch(`${base}/arr-series:s:1/poster`)).arrayBuffer()
    expect(fetched).toHaveLength(1)
    expect(fetched[0]?.url).toBe('http://sonarr.test/MediaCover/1/poster.jpg')
    expect(fetched[0]?.url).not.toContain('SECRET-KEY')
    expect(readdirSync(join(dir, 'cache'))).toHaveLength(1)
    expect(logger.lines.map((line) => line.message).join()).not.toContain('SECRET-KEY')
  })

  it('serves the photo of a person of an item through the same plane, and refuses any other image name', async () => {
    const people = await serve({
      ...makeDeps(),
      source: async (_id, which) =>
        which === 'person-77' ? [{ kind: 'remote', url: REMOTE_OK }] : [],
    })
    const photo = await fetch(`${people}/arr-movies:m:7/person-77`)
    expect(photo.status).toBe(200)
    expect(remoteFetched).toEqual([REMOTE_OK])
    expect((await fetch(`${people}/arr-movies:m:7/person-78`)).status).toBe(404)
    expect((await fetch(`${people}/arr-movies:m:7/person-x`)).status).toBe(404)
    expect((await fetch(`${people}/arr-movies:m:7/actor-77`)).status).toBe(404)
    expect(remoteFetched).toEqual([REMOTE_OK])
  })

  it('serves the Sonarr screenshot of an episode from the arr', async () => {
    const res = await fetch(`${base}/arr-series:e:101/poster`)
    expect(res.status).toBe(200)
    expect(fetched[0]?.url).toBe('http://sonarr.test/MediaCover/1/101-720.jpg')
  })

  it('fetches an absolute https screenshot with no arr key and never the frame', async () => {
    const res = await fetch(`${base}/dir:e:3/poster`)
    expect(res.status).toBe(200)
    expect(remoteFetched).toEqual([REMOTE_OK])
    expect(fetched).toHaveLength(0)
    expect(grabbed).toHaveLength(0)
  })

  it('falls back to the frame when the remote fetch fails, and remembers a failed frame', async () => {
    const res = await fetch(`${base}/dir:e:4/poster`)
    expect(res.status).toBe(200)
    expect(Buffer.from(await res.arrayBuffer()).equals(FRAME)).toBe(true)
    expect(grabbed).toEqual([{ filePath: '/tv/c.mkv', durationMs: 600_000 }])
  })

  it('runs at most 2 grabs at once through the plane', async () => {
    grabDelayMs = 30
    const ids = ['dir:e:21', 'dir:e:22', 'dir:e:23', 'dir:e:24', 'dir:e:25']
    const answers = await Promise.all(ids.map((id) => fetch(`${base}/${id}/poster`)))
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200])
    expect(grabbed).toHaveLength(5)
    expect(peak).toBe(2)
  })

  it('refuses a grab at once, with a logged reason, when the queue is full', async () => {
    grabDelayMs = 40
    logger.lines.length = 0
    const small = await serve({ ...makeDeps(), grabConcurrency: 1, grabQueueLimit: 1 })
    const answers = await Promise.all(
      ['dir:e:21', 'dir:e:22', 'dir:e:23'].map((id) => fetch(`${small}/${id}/poster`)),
    )
    expect(answers.map((answer) => answer.status).toSorted()).toEqual([200, 200, 404])
    const refusal = logger.lines.find((line) => line.message === 'frame grab refused')
    expect(refusal?.tags).toHaveProperty('itemId')
  })

  it('retries a failed grab after the memory expires, not before', async () => {
    await fetch(`${base}/dir:e:2/poster`)
    await fetch(`${base}/dir:e:2/poster`)
    expect(grabbed).toHaveLength(1)
    clock = 31 * 60_000
    await fetch(`${base}/dir:e:2/poster`)
    expect(grabbed).toHaveLength(2)
  })

  it('cuts a frame from the file once, caches it, and does not touch the arr', async () => {
    const first = await fetch(`${base}/dir:e:1/poster`)
    expect(first.status).toBe(200)
    expect(Buffer.from(await first.arrayBuffer()).equals(FRAME)).toBe(true)
    await (await fetch(`${base}/dir:e:1/poster`)).arrayBuffer()
    expect(grabbed).toEqual([{ filePath: '/tv/a.mkv', durationMs: 600_000 }])
    expect(fetched).toHaveLength(0)
  })

  it('remembers a failed grab: 404, one attempt, one logged refusal with the item id', async () => {
    logger.lines.length = 0
    expect((await fetch(`${base}/dir:e:2/poster`)).status).toBe(404)
    expect((await fetch(`${base}/dir:e:2/poster`)).status).toBe(404)
    expect(grabbed).toHaveLength(1)
    const failure = logger.lines.find((line) => line.message === 'frame grab failed')
    expect(failure?.tags).toEqual({ itemId: 'dir:e:2' })
  })

  it('answers 404 for an unknown item, a missing cover and a malformed request', async () => {
    for (const path of [
      '/arr-series:s:2/poster',
      '/arr-series:s:1/fanart',
      '/arr-series:s:1',
      '/../x/poster',
      '/arr-series:s:1/poster/extra',
    ]) {
      expect((await fetch(`${base}${path}`)).status).toBe(404)
    }
  })

  it('the real remote fetch refuses anything but https and sends no key header', async () => {
    await expect(httpRemoteFetch('http://artworks.example.com/a.jpg')).rejects.toThrow('https')
    await expect(httpRemoteFetch('file:///etc/passwd')).rejects.toThrow('https')
  })

  it('fetches an absolute http cover on the arr origin through the arr, with the key', async () => {
    const response = await fetch(`${base}/arr-series:e:abs/poster`)
    expect(response.status).toBe(200)
    expect(fetched).toEqual([
      { url: 'http://sonarr.test/MediaCover/1/abs-720.jpg', key: 'SECRET-KEY' },
    ])
    expect(remoteFetched).toEqual([])
  })

  it('refuses an absolute http cover on another host: nothing fetched, no key sent, logged', async () => {
    logger.lines.length = 0
    expect((await fetch(`${base}/arr-series:e:evil/poster`)).status).toBe(404)
    expect(fetched).toEqual([])
    expect(remoteFetched).toEqual([])
    const line = logger.lines.find((entry) => entry.message === 'image skipped: no usable source')
    expect(line?.tags).toEqual({ itemId: 'arr-series:e:evil' })
  })

  it('never follows a cover path to another host', () => {
    expect(coverUrl(ARR, '/MediaCover/1/poster.jpg')).toBe(
      'http://sonarr.test/MediaCover/1/poster.jpg',
    )
    expect(coverUrl(ARR, '//evil.test/x.jpg')).toBeNull()
    expect(coverUrl(ARR, 'http://evil.test/x.jpg')).toBeNull()
    expect(coverUrl(ARR, 'http://sonarr.test:8080/x.jpg')).toBeNull()
    expect(coverUrl(ARR, 'http://sonarr.test@evil.test/x.jpg')).toBeNull()
    expect(coverUrl(ARR, 'http://sonarr.test/MediaCover/1/a.jpg')).toBe(
      'http://sonarr.test/MediaCover/1/a.jpg',
    )
  })

  it('drops a cached file that is not an image and fetches it again', async () => {
    expect((await fetch(`${base}/arr-series:s:1/poster`)).status).toBe(200)
    const [name] = readdirSync(join(dir, 'cache'))
    const cached = join(dir, 'cache', name ?? '')
    writeFileSync(cached, 'garbage, not an image')
    const again = await fetch(`${base}/arr-series:s:1/poster`)
    expect(again.status).toBe(200)
    expect(again.headers.get('content-type')).toBe('image/jpeg')
    expect(fetched).toHaveLength(2)
    expect(readFileSync(cached).equals(JPEG)).toBe(true)
    expect(logger.lines.some((line) => line.message.includes('cached image is not an image'))).toBe(
      true,
    )
  })

  it('serves the new picture to a request made while the old address is still looked up', async () => {
    let lookups = 0
    let release: () => void = () => undefined
    const held = new Promise<void>((done) => (release = done))
    const address = await serve({
      ...makeDeps(),
      source: async () => {
        lookups += 1
        if (lookups > 1) return [{ kind: 'remote', url: REMOTE_OK }]
        await held
        return [{ kind: 'arr', path: '/MediaCover/1/poster.jpg', sourceId: 'arr-series' }]
      },
    })
    const old = fetch(`${address}/arr-series%3As%3A1/poster`)
    while (lookups === 0) await new Promise((done) => setTimeout(done, 5))
    const fresh = fetch(`${address}/arr-series%3As%3A1/poster?v=2`)
    await new Promise((done) => setTimeout(done, 50))
    release()
    await Promise.all([old, fresh])

    expect(remoteFetched).toEqual([REMOTE_OK])
  })

  it('does not join the load of another source of the same picture', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((done) => (release = done))
    const load = createImageLoader({
      ...makeDeps(),
      fetchRemote: async (url) => {
        if (url === REMOTE_BAD) {
          await held
          return JPEG
        }
        return FRAME
      },
    })
    const old = load('arr-series:s:1', 'poster', [{ kind: 'remote', url: REMOTE_BAD }])
    const fresh = load('arr-series:s:1', 'poster', [{ kind: 'remote', url: REMOTE_OK }])
    release()

    expect((await fresh)?.bytes).toEqual(FRAME)
    expect((await old)?.bytes).toEqual(JPEG)
  })
})

describe('httpImageFetch', () => {
  it('never follows a redirect, so the key reaches no other URL', async () => {
    const seen: string[] = []
    const target = createServer((req, res) => {
      seen.push(String(req.headers['x-api-key']))
      res.end('x')
    })
    await new Promise<void>((done) => target.listen(0, '127.0.0.1', done))
    const targetAddress = target.address()
    const targetPort =
      typeof targetAddress === 'object' && targetAddress !== null ? targetAddress.port : 0
    const arr = createServer((_req, res) => {
      res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/steal` })
      res.end()
    })
    await new Promise<void>((done) => arr.listen(0, '127.0.0.1', done))
    const arrAddress = arr.address()
    const arrPort = typeof arrAddress === 'object' && arrAddress !== null ? arrAddress.port : 0
    try {
      await expect(
        httpImageFetch(`http://127.0.0.1:${arrPort}/c.jpg`, 'SECRET-KEY'),
      ).rejects.toThrow(/redirect refused/)
      expect(seen).toEqual([])
    } finally {
      await new Promise<void>((done) => arr.close(() => done()))
      await new Promise<void>((done) => target.close(() => done()))
    }
  })
})
