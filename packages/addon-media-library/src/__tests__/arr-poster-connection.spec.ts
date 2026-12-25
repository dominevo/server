import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createImagePlaneHandler } from '../img-plane.js'
import {
  MediaLibrarySettingsSchema,
  posterArrSource,
  posterArrSourceOf,
  resolveSources,
} from '../settings.js'
import { recordingLogger } from './helpers.js'

const connected = {
  seriesArrUrl: 'http://sonarr.example',
  seriesArrKey: 'k1',
  moviesArrUrl: 'http://radarr.example',
  moviesArrKey: 'k2',
}

describe('the poster source of an arr item uses the connection, not the harvest switch', () => {
  it('serves posters while the source switch is off', () => {
    const sources = resolveSources(
      MediaLibrarySettingsSchema.parse({
        ...connected,
        seriesArrSourceEnabled: false,
        moviesArrSourceEnabled: false,
      }),
    )
    expect(posterArrSource(sources, 'arr-series')?.apiKey).toBe('k1')
    expect(posterArrSource(sources, 'arr-movies')?.baseUrl).toBe('http://radarr.example')
  })

  it('answers null for a foreign source id or when no connection exists', () => {
    const sources = resolveSources(MediaLibrarySettingsSchema.parse({ seriesArrUrl: 'http://x' }))
    expect(posterArrSource(sources, 'arr-series')).toBeNull()
    expect(posterArrSource(sources, 'folder')).toBeNull()
  })
})

describe('the image plane wiring', () => {
  it('serves an arr poster while the source switch is off, through the read the addon uses', async () => {
    const settings = MediaLibrarySettingsSchema.parse({
      ...connected,
      seriesArrSourceEnabled: false,
    })
    const dir = mkdtempSync(join(tmpdir(), 'dominevo-poster-'))
    const urls: string[] = []
    const handler = createImagePlaneHandler({
      source: async () => [
        { kind: 'arr', path: '/MediaCover/1/poster.jpg', sourceId: 'arr-series' },
      ],
      arrSource: async (sourceId) => posterArrSourceOf(settings, sourceId),
      cacheDir: join(dir, 'cache'),
      fetchImage: async (url) => {
        urls.push(url)
        return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
      },
      fetchRemote: async () => Buffer.alloc(0),
      roots: async () => [],
      grabFrame: async () => Buffer.alloc(0),
      logger: recordingLogger(),
    })
    const server = createServer((req, res) => void handler(req, res, 'ann'))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    try {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      const res = await fetch(`http://127.0.0.1:${port}/arr-series:s:1/poster`)
      expect(res.status).toBe(200)
      expect(urls).toEqual(['http://sonarr.example/MediaCover/1/poster.jpg'])
    } finally {
      await new Promise<void>((done) => server.close(() => done()))
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
