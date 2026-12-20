/**
 * The tile proxy's client and its disk cache (planning#1383), on a real temp directory:
 * a tile is fetched once; the stored copy lives as long as the upstream's Cache-Control says (and
 * `no-store` is not kept); the cache is bounded by total size; a restart keeps it; one request
 * per tile in flight; one generic User-Agent.
 *
 * Disarm: skip the `cache.get` in `getTile` and the hit row fetches twice; ignore `no-store` and
 * the no-store row keeps the tile; drop `evict` and the size row grows past its cap.
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BoundedDiskCache } from '../bounded-disk-cache.js'
import { MIN_TILE_TTL_MS, TILE_USER_AGENT, ttlFromCacheControl } from '../tile-client.js'
import { TEMPLATE, makeTileWorld, recordingLogger, tempDir } from './support.js'
import { TileClient } from '../tile-client.js'

const TILE = { z: 3, x: 2, y: 1 }

describe('TileClient', () => {
  it('fetches a tile once and serves the stored copy after', async () => {
    const w = await makeTileWorld({})
    const first = await w.client.getTile(TILE)
    const second = await w.client.getTile(TILE)
    expect(first).toMatchObject({ kind: 'tile', cache: 'miss' })
    expect(second).toMatchObject({ kind: 'tile', cache: 'hit' })
    expect(w.requests).toHaveLength(1)
    expect(w.requests[0]!.url).toBe('https://tiles.example.test/3/2/1.png')
  })

  it('identifies itself with one generic User-Agent', async () => {
    const w = await makeTileWorld({})
    await w.client.getTile(TILE)
    expect(w.requests[0]!.userAgent).toBe(TILE_USER_AGENT)
    expect(TILE_USER_AGENT).toMatch(/^Dominevo-Map\/\d+$/)
  })

  it('keeps a tile for the age the upstream names, then asks again', async () => {
    const w = await makeTileWorld({ reply: () => ({ cacheControl: 'public, max-age=7200' }) })
    await w.client.getTile(TILE)
    w.clock.now += 7_000_000
    expect((await w.client.getTile(TILE)).kind).toBe('tile')
    expect(w.requests).toHaveLength(1)
    w.clock.now += 300_000
    await w.client.getTile(TILE)
    expect(w.requests).toHaveLength(2)
  })

  it('does not keep a tile the upstream said not to store', async () => {
    const w = await makeTileWorld({ reply: () => ({ cacheControl: 'no-store' }) })
    await w.client.getTile(TILE)
    await w.client.getTile(TILE)
    expect(w.requests).toHaveLength(2)
  })

  it('answers failed for an upstream error, a non-image and logs it, keeping nothing', async () => {
    const bad = await makeTileWorld({ reply: () => ({ status: 503 }) })
    expect(await bad.client.getTile(TILE)).toEqual({ kind: 'failed' })
    expect(bad.lines.some((l) => l.level === 'warn')).toBe(true)
    const html = await makeTileWorld({ reply: () => ({ contentType: 'text/html' }) })
    expect(await html.client.getTile(TILE)).toEqual({ kind: 'failed' })
    expect(await html.client.getTile(TILE)).toEqual({ kind: 'failed' })
    expect(html.requests).toHaveLength(2)
  })

  it('shares one upstream request between two askers of one tile', async () => {
    const w = await makeTileWorld({})
    await Promise.all([w.client.getTile(TILE), w.client.getTile(TILE)])
    expect(w.requests).toHaveLength(1)
  })

  it('never has more than two requests in flight', async () => {
    let active = 0
    let peak = 0
    const w = await makeTileWorld({})
    const realFetch = w.client['deps'].fetchFn
    const slow: typeof fetch = async (input, init) => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 5))
      active -= 1
      return realFetch(input, init)
    }
    const client = new (w.client.constructor as typeof import('../tile-client.js').TileClient)({
      ...w.client['deps'],
      fetchFn: slow,
    })
    await Promise.all([0, 1, 2, 3, 4, 5].map((x) => client.getTile({ z: 3, x, y: 0 })))
    expect(peak).toBeLessThanOrEqual(2)
  })
})

describe('ttlFromCacheControl', () => {
  it('reads max-age within bounds and honours no-store', () => {
    expect(ttlFromCacheControl('public, max-age=86400')).toBe(86_400_000)
    expect(ttlFromCacheControl('max-age=1')).toBe(MIN_TILE_TTL_MS)
    expect(ttlFromCacheControl('max-age=99999999999')).toBe(30 * 24 * 3_600_000)
    expect(ttlFromCacheControl('no-store')).toBeNull()
    expect(ttlFromCacheControl(null)).toBe(7 * 24 * 3_600_000)
  })
})

describe('BoundedDiskCache', () => {
  it('evicts the least recently used entries to stay under its size cap', async () => {
    const w = await makeTileWorld({})
    const cache = new BoundedDiskCache({ dir: join(w.dir, 'bounded'), maxBytes: 250, now: () => w.clock.now })
    const blob = (n: number) => Buffer.alloc(100, n)
    await cache.put('a', blob(1), 'image/png', 1_000_000)
    await cache.put('b', blob(2), 'image/png', 1_000_000)
    await cache.get('a') // a is now more recent than b
    await cache.put('c', blob(3), 'image/png', 1_000_000)
    expect(cache.size).toBeLessThanOrEqual(250)
    expect(await cache.get('b')).toBeNull()
    expect(await cache.get('a')).not.toBeNull()
    expect(await cache.get('c')).not.toBeNull()
  })

  it('expires an entry past its age and drops it from the total', async () => {
    const w = await makeTileWorld({})
    const cache = new BoundedDiskCache({ dir: join(w.dir, 'ttl'), maxBytes: 1000, now: () => w.clock.now })
    await cache.put('k', Buffer.alloc(10), 'image/png', 1_000)
    w.clock.now += 1_001
    expect(await cache.get('k')).toBeNull()
    expect(cache.size).toBe(0)
  })

  it('keeps its entries across a restart', async () => {
    const w = await makeTileWorld({})
    const options = { dir: join(w.dir, 'restart'), maxBytes: 1000, now: () => w.clock.now }
    await new BoundedDiskCache(options).put('k', Buffer.from('hello'), 'image/png', 100_000)
    const reopened = new BoundedDiskCache(options)
    expect((await reopened.get('k'))?.bytes.toString()).toBe('hello')
    expect(reopened.size).toBe(5)
  })

  it('refuses a key that could leave its directory, and a body bigger than the cap', async () => {
    const w = await makeTileWorld({})
    const cache = new BoundedDiskCache({ dir: join(w.dir, 'keys'), maxBytes: 10, now: () => w.clock.now })
    await cache.put('../escape', Buffer.alloc(1), 'image/png', 1_000)
    expect(await cache.get('../escape')).toBeNull()
    await cache.put('big', Buffer.alloc(11), 'image/png', 1_000)
    expect(await cache.get('big')).toBeNull()
  })

  describe('an upstream body is bounded before and while it is read', () => {
    async function clientFor(respond: (init: RequestInit | undefined) => Response) {
      const dir = await tempDir()
      const inits: (RequestInit | undefined)[] = []
      const cache = new BoundedDiskCache({ dir: join(dir, 'tile'), maxBytes: 10_000_000, now: () => 1 })
      const client = new TileClient({
        cache,
        fetchFn: (_input, init) => {
          inits.push(init)
          return Promise.resolve(respond(init))
        },
        readTemplate: () => Promise.resolve(TEMPLATE),
        logger: recordingLogger([]),
      })
      return { client, inits }
    }
    const CHUNK = 64 * 1024

    it('refuses on a declared Content-Length over the cap without reading the body', async () => {
      let pulled = 0
      let cancelled = false
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1
          controller.enqueue(new Uint8Array(CHUNK))
          if (pulled > 200) controller.close()
        },
        cancel() {
          cancelled = true
        },
      })
      const { client } = await clientFor(
        () => new Response(body, { headers: { 'content-type': 'image/png', 'content-length': String(10_000_000) } }),
      )
      expect((await client.getTile(TILE)).kind).toBe('failed')
      expect(cancelled).toBe(true)
      expect(pulled).toBeLessThanOrEqual(2)
    })

    it('aborts a body with no declared length once it passes the cap', async () => {
      let pulled = 0
      let cancelled = false
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1
          controller.enqueue(new Uint8Array(CHUNK))
          if (pulled > 200) controller.close()
        },
        cancel() {
          cancelled = true
        },
      })
      const { client } = await clientFor(() => new Response(body, { headers: { 'content-type': 'image/png' } }))
      expect((await client.getTile(TILE)).kind).toBe('failed')
      expect(cancelled).toBe(true)
      expect(pulled).toBeLessThan(20)
    })

    it('does not follow a redirect', async () => {
      const { client, inits } = await clientFor(() => new Response(new Uint8Array(10), { headers: { 'content-type': 'image/png' } }))
      await client.getTile(TILE)
      expect(inits[0]?.redirect).toBe('error')
    })
  })
})
