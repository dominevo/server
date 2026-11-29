/**
 * Product pictures of the Zigbee devices, served through the hub. The browser never contacts an
 * outside site: this provider downloads each MODEL's picture once from the fixed Zigbee2MQTT image
 * host, keeps it on disk (bounded, keyed by model) and serves it on its own data plane. A node
 * carries a hub-relative `imageRef` only once the picture is on disk; until then it is `null` and a
 * background download is started (a failed one is logged and retried no sooner than the cooldown).
 *
 * `ctx.peerBytes` does not fit: it is addon-to-addon, loopback, one take per ticket. A browser
 * reaches an addon's bytes through `ctx.dataPlane`, behind the hub's session auth.
 */
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { AddonDataPlane, AddonDataPlaneHandle, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'

export const Z2M_IMAGE_HOST = 'www.zigbee2mqtt.io'
export const Z2M_IMAGE_BASE_PATH = '/images/devices/'
export const Z2M_IMAGE_PREFIX = 'z2m-images'
export const Z2M_IMAGE_MAX_BYTES = 512 * 1024
export const Z2M_IMAGE_MAX_FILES = 400
export const Z2M_IMAGE_RETRY_MS = 10 * 60_000
export const Z2M_IMAGE_FETCH_TIMEOUT_MS = 10_000
const MAX_IN_FLIGHT = 3
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._()+-]{0,79}$/
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]

/** The cache key (and file stem) of a model: Z2M's own naming (`/` becomes `-`), or null if unsafe. */
export function imageKeyOf(model: string | null | undefined): string | null {
  if (model === null || model === undefined) return null
  const key = model.trim().replace(/\//g, '-')
  if (!KEY_PATTERN.test(key) || key.includes('..')) return null
  return key
}

/**
 * The one URL a picture is fetched from. A `definition.icon` is preferred when it names the fixed
 * host's images folder over https; anything else (another host, another scheme, a traversal, a
 * port or credentials) is ignored and the model's own URL is used.
 */
export function imageUrlOf(key: string, icon: string | null | undefined): string {
  const fallback = `https://${Z2M_IMAGE_HOST}${Z2M_IMAGE_BASE_PATH}${key}.png`
  if (icon === null || icon === undefined) return fallback
  let url: URL
  try {
    url = new URL(icon)
  } catch {
    return fallback
  }
  const ok =
    url.protocol === 'https:' &&
    url.hostname === Z2M_IMAGE_HOST &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.pathname.startsWith(Z2M_IMAGE_BASE_PATH) &&
    /^[A-Za-z0-9._()+-]+$/.test(url.pathname.slice(Z2M_IMAGE_BASE_PATH.length)) &&
    !url.pathname.includes('..')
  return ok ? url.toString() : fallback
}

export interface ImageFetchResponse {
  readonly ok: boolean
  readonly status: number
  readonly headers?: { get(name: string): string | null }
  /** When present the body is read incrementally and abandoned once it passes the size cap. */
  readonly body?: ReadableStream<Uint8Array> | null
  arrayBuffer(): Promise<ArrayBuffer>
}

export type ImageFetch = (
  url: string,
  init: { signal: AbortSignal; redirect: 'error' },
) => Promise<ImageFetchResponse>

export interface Z2mImageCacheOptions {
  readonly dir: string
  readonly logger: IScopedLogger
  readonly fetchImpl?: ImageFetch
  readonly now?: () => number
  readonly maxFiles?: number
}

function isPng(bytes: Uint8Array): boolean {
  return PNG_MAGIC.every((b, i) => bytes[i] === b)
}

function tooLarge(size: number): Error {
  return new Error(`unexpected size ${size} bytes`)
}

/** The body, refused on a declared length over the cap and abandoned the moment a read passes it. */
async function readCapped(res: ImageFetchResponse, max: number): Promise<Uint8Array> {
  const declared = Number(res.headers?.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined)
    throw tooLarge(declared)
  }
  if (res.body === undefined || res.body === null) return new Uint8Array(await res.arrayBuffer())
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      throw tooLarge(total)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }
  return out
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}

export class Z2mImageCache {
  private opts: Z2mImageCacheOptions | null = null
  private readonly cached = new Set<string>()
  private readonly retryAt = new Map<string, number>()
  private readonly inFlight = new Map<string, Promise<void>>()

  /** Point the cache at its directory (the addon's data dir); until then every ref is null. */
  configure(opts: Z2mImageCacheOptions): void {
    this.opts = opts
    this.cached.clear()
    this.retryAt.clear()
    mkdirSync(opts.dir, { recursive: true })
    for (const name of readdirSync(opts.dir)) {
      if (name.endsWith('.tmp')) {
        rmSync(join(opts.dir, name), { force: true })
        continue
      }
      const stem = name.endsWith('.png') ? name.slice(0, -4) : null
      if (stem !== null && imageKeyOf(stem) === stem) this.cached.add(stem)
    }
  }

  /** The hub-relative URL of a cached picture; otherwise null, and a download is started (bounded). */
  refFor(
    addonId: string,
    model: string | null | undefined,
    icon: string | null | undefined,
  ): string | null {
    const opts = this.opts
    const key = imageKeyOf(model)
    if (opts === null || key === null) return null
    if (this.cached.has(key)) return `/addon/${addonId}/${Z2M_IMAGE_PREFIX}/${key}.png`
    const now = (opts.now ?? Date.now)()
    if (this.inFlight.has(key) || this.inFlight.size >= MAX_IN_FLIGHT) return null
    if ((this.retryAt.get(key) ?? 0) > now) return null
    this.retryAt.set(key, now + Z2M_IMAGE_RETRY_MS)
    const run = this.download(opts, key, imageUrlOf(key, icon)).finally(() =>
      this.inFlight.delete(key),
    )
    this.inFlight.set(key, run)
    return null
  }

  /** Resolves when every download started so far has finished (tests, shutdown). */
  async idle(): Promise<void> {
    await Promise.all([...this.inFlight.values()])
  }

  private async download(opts: Z2mImageCacheOptions, key: string, url: string): Promise<void> {
    const fetchImpl: ImageFetch = opts.fetchImpl ?? ((u, init) => fetch(u, init))
    try {
      const res = await fetchImpl(url, {
        signal: AbortSignal.timeout(Z2M_IMAGE_FETCH_TIMEOUT_MS),
        redirect: 'error',
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const bytes = await readCapped(res, Z2M_IMAGE_MAX_BYTES)
      if (bytes.byteLength === 0 || bytes.byteLength > Z2M_IMAGE_MAX_BYTES)
        throw tooLarge(bytes.byteLength)
      if (!isPng(bytes)) throw new Error('not a PNG')
      const target = join(opts.dir, `${key}.png`)
      const tmp = `${target}.tmp`
      await writeFile(tmp, bytes)
      await rename(tmp, target)
      this.cached.add(key)
      this.retryAt.delete(key)
      await this.evict(opts)
    } catch (err: unknown) {
      opts.logger.warn(
        'zigbee2mqtt: a device picture could not be downloaded; it is retried later',
        { meta: { key, error: errMsg(err), retryInMs: Z2M_IMAGE_RETRY_MS } },
      )
    }
  }

  /** Keep the newest `maxFiles` pictures; the oldest by modification time go first. */
  private async evict(opts: Z2mImageCacheOptions): Promise<void> {
    const max = opts.maxFiles ?? Z2M_IMAGE_MAX_FILES
    if (this.cached.size <= max) return
    const aged = [...this.cached].map((key) => {
      try {
        return { key, at: statSync(join(opts.dir, `${key}.png`)).mtimeMs }
      } catch {
        return { key, at: 0 }
      }
    })
    aged.sort((a, b) => a.at - b.at)
    for (const { key } of aged.slice(0, this.cached.size - max)) {
      this.cached.delete(key)
      await rm(join(opts.dir, `${key}.png`), { force: true })
    }
  }

  /** Host the pictures behind the hub's session auth. */
  serve(dataPlane: AddonDataPlane): Promise<AddonDataPlaneHandle> {
    return dataPlane.serve({
      prefix: Z2M_IMAGE_PREFIX,
      access: 'authenticated',
      handler: this.handler,
    })
  }

  /** The data-plane handler: `GET /<key>.png`, from the cache only (a request never fetches). */
  readonly handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const opts = this.opts
    const match = /^\/([^/?#]+)\.png(?:\?.*)?$/.exec(req.url ?? '')
    const key = match?.[1] === undefined ? null : imageKeyOf(decodeSafe(match[1]))
    if (opts === null || key === null || !this.cached.has(key) || req.method !== 'GET') {
      res.writeHead(404).end()
      return
    }
    try {
      const file = join(opts.dir, `${key}.png`)
      const [bytes, info] = await Promise.all([readFile(file), stat(file)])
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-length': info.size,
        'cache-control': 'private, max-age=86400',
        'x-content-type-options': 'nosniff',
      })
      res.end(bytes)
    } catch (err: unknown) {
      opts.logger.warn('zigbee2mqtt: a cached device picture could not be read', {
        meta: { key, error: errMsg(err) },
      })
      this.cached.delete(key)
      res.writeHead(404).end()
    }
  }
}

/** The process-wide cache: the mesh provider of every device reads it, the addon configures it. */
export const z2mImages = new Z2mImageCache()
