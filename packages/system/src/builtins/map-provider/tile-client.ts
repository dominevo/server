/**
 * The ONE client of the tile service (planning#1383). Every tile, whether a browser asked for it
 * through the proxy route or a static picture needs it, is fetched here: one in-flight request
 * per tile, at most {@link UPSTREAM_CONCURRENCY} at once (the public service allows two), a
 * generic User-Agent, and a stored copy kept for as long as the upstream's `Cache-Control` says
 * (bounded below and above). A tile the service said not to store is served and not kept.
 */
import { type IScopedLogger, errMsg } from '@dominevo/types'
import type { BoundedDiskCache } from './bounded-disk-cache.js'
import { fillTemplate, type TileAddress } from './tile-math.js'

/** Generic on purpose: the service sees an application name, never a site or a person. */
export const TILE_USER_AGENT = 'Dominevo-Map/1'
export const UPSTREAM_CONCURRENCY = 2
/** The kept copy lives this long when the upstream names no age. */
export const DEFAULT_TILE_TTL_MS: number = 7 * 24 * 60 * 60 * 1_000
export const MIN_TILE_TTL_MS: number = 60 * 60 * 1_000
export const MAX_TILE_TTL_MS: number = 30 * 24 * 60 * 60 * 1_000
const REQUEST_TIMEOUT_MS = 10_000
const MAX_TILE_BYTES = 512 * 1024

export interface TileBytes {
  readonly bytes: Buffer
  readonly contentType: string
}

export type TileOutcome =
  | { readonly kind: 'tile'; readonly tile: TileBytes; readonly cache: 'hit' | 'miss' }
  | { readonly kind: 'failed' }

export interface TileClientDeps {
  readonly cache: BoundedDiskCache
  readonly fetchFn: typeof fetch
  /** The upstream template, read per request so a settings change applies at once. */
  readonly readTemplate: () => Promise<string>
  readonly logger: IScopedLogger
}

/** The age the upstream allows a copy to be kept: `null` = do not keep it. */
export function ttlFromCacheControl(header: string | null): number | null {
  if (header === null) return DEFAULT_TILE_TTL_MS
  const directives = header.toLowerCase().split(',').map((d) => d.trim())
  if (directives.includes('no-store')) return null
  const maxAge = directives.find((d) => d.startsWith('max-age='))
  if (maxAge === undefined) return DEFAULT_TILE_TTL_MS
  const seconds = Number(maxAge.slice('max-age='.length))
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_TILE_TTL_MS
  return Math.min(MAX_TILE_TTL_MS, Math.max(MIN_TILE_TTL_MS, seconds * 1_000))
}

export class TileClient {
  private readonly inFlight = new Map<string, Promise<TileOutcome>>()
  private active = 0
  private readonly waiting: (() => void)[] = []

  constructor(private readonly deps: TileClientDeps) {}

  /** The cache key of a tile at the configured template: another service is another tile. */
  private keyOf(template: string, tile: TileAddress): string {
    return `t-${fingerprint(template)}-${String(tile.z)}-${String(tile.x)}-${String(tile.y)}`
  }

  async getTile(tile: TileAddress): Promise<TileOutcome> {
    const template = await this.deps.readTemplate()
    const key = this.keyOf(template, tile)
    const kept = await this.deps.cache.get(key)
    if (kept !== null) {
      return { kind: 'tile', tile: { bytes: kept.bytes, contentType: kept.contentType }, cache: 'hit' }
    }
    const joined = this.inFlight.get(key)
    if (joined !== undefined) return joined
    const started = this.fetchUpstream(template, tile, key).finally(() => {
      this.inFlight.delete(key)
    })
    this.inFlight.set(key, started)
    return started
  }

  private async slot<T>(run: () => Promise<T>): Promise<T> {
    if (this.active >= UPSTREAM_CONCURRENCY) {
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    }
    this.active += 1
    try {
      return await run()
    } finally {
      this.active -= 1
      this.waiting.shift()?.()
    }
  }

  private async fetchUpstream(
    template: string,
    tile: TileAddress,
    key: string,
  ): Promise<TileOutcome> {
    const url = fillTemplate(template, tile)
    try {
      const res = await this.slot(() =>
        this.deps.fetchFn(url, {
          headers: { 'user-agent': TILE_USER_AGENT, accept: 'image/*' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          redirect: 'error',
        }),
      )
      if (!res.ok) throw new Error(`tile service ${String(res.status)}`)
      const contentType = res.headers.get('content-type') ?? ''
      if (!contentType.startsWith('image/')) throw new Error('tile service answered a non-image')
      const declared = Number(res.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > MAX_TILE_BYTES) {
        await res.body?.cancel()
        throw new Error('tile size out of range')
      }
      const bytes = await readBounded(res, MAX_TILE_BYTES)
      if (bytes.length === 0) throw new Error('tile size out of range')
      const ttl = ttlFromCacheControl(res.headers.get('cache-control'))
      if (ttl !== null) await this.deps.cache.put(key, bytes, contentType, ttl)
      return { kind: 'tile', tile: { bytes, contentType }, cache: 'miss' }
    } catch (err: unknown) {
      this.deps.logger.warn('map tile fetch failed', {
        meta: { z: tile.z, x: tile.x, y: tile.y, error: errMsg(err) },
      })
      return { kind: 'failed' }
    }
  }
}

/** The body, counted as it arrives: past `max` the stream is cancelled and nothing is buffered further. */
async function readBounded(res: Response, max: number): Promise<Buffer> {
  if (res.body === null) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel()
      throw new Error('tile size out of range')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/** A short stable tag of a template, for the cache key (not a secret, only an identity). */
function fingerprint(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0
  return h.toString(36)
}
