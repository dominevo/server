import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coverUrl, createImagePlaneHandler } from '../img-plane.js'
import type { ArrSourceSettings } from '../settings.js'
import { recordingLogger } from './helpers.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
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
  let base = ''
  let close: () => Promise<void> = async () => {}

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-img-'))
    fetched.length = 0
    const handler = createImagePlaneHandler({
      source: async (id, which) =>
        id === 'arr-series:s:1' && which === 'poster'
          ? { source: '/MediaCover/1/poster.jpg', sourceId: 'arr-series' }
          : null,
      arrSource: async (sourceId) => (sourceId === 'arr-series' ? ARR : null),
      cacheDir: join(dir, 'cache'),
      fetchImage: async (url, key) => {
        fetched.push({ url, key })
        return JPEG
      },
      logger,
    })
    const server = createServer((req, res) => void handler(req, res))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
    close = () => new Promise<void>((done) => server.close(() => done()))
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

  it('never follows a cover path to another host', () => {
    expect(coverUrl(ARR, '/MediaCover/1/poster.jpg')).toBe(
      'http://sonarr.test/MediaCover/1/poster.jpg',
    )
    expect(coverUrl(ARR, '//evil.test/x.jpg')).toBeNull()
    expect(coverUrl(ARR, 'http://evil.test/x.jpg')).toBeNull()
  })
})
