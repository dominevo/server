/**
 * Product pictures of the CCU's device types, kept in this addon. They are never bundled into the
 * package: each TYPE's picture (not each device's) is fetched ONCE from the CCU's own WebUI device
 * images, stored on disk (bounded, keyed by type) and served on the addon's data plane behind the
 * hub's session auth. A device row carries a hub-relative `imageRef` only once the picture is on disk;
 * until then it is `null` (the app draws a glyph) and a background download is started. A type the
 * CCU has no picture for is retried no sooner than the cooldown; a request never fetches.
 *
 * Which file the WebUI uses for a type is the CCU firmware's own naming; `ccuImageCandidates` lists
 * the paths tried, in order, and the first PNG wins.
 */
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { AddonDataPlane, AddonDataPlaneHandle, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'

export const CCU_IMAGE_PREFIX = 'ccu-images'
export const CCU_IMAGE_MAX_BYTES = 512 * 1024
export const CCU_IMAGE_MAX_FILES = 300
export const CCU_IMAGE_RETRY_MS = 6 * 60 * 60_000
export const CCU_IMAGE_FETCH_TIMEOUT_MS = 8_000
const MAX_IN_FLIGHT = 2
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._()+-]{0,79}$/
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]
/** The folders of the CCU WebUI's device pictures: the larger rendering first, then the thumbnail. */
const IMAGE_FOLDERS: readonly string[] = ['/config/img/devices/250/', '/config/img/devices/50/']

/** The cache key (and file stem) of a device type, or null when it is not a safe file name. */
export function imageKeyOf(type: string | null | undefined): string | null {
  if (type === null || type === undefined) return null
  const key = type.trim()
  if (!KEY_PATTERN.test(key) || key.includes('..')) return null
  return key
}

/** Every path of the CCU's WebUI tried for a type, in order. */
export function ccuImageCandidates(key: string): readonly string[] {
  const names = [...new Set([key, key.toLowerCase()])]
  const out: string[] = []
  for (const folder of IMAGE_FOLDERS) {
    for (const name of names) out.push(`${folder}${name}.png`, `${folder}${name}_thumb.png`)
  }
  return out
}

export interface ImageFetchResponse {
  readonly ok: boolean
  readonly status: number
  readonly headers?: { get(name: string): string | null }
  arrayBuffer(): Promise<ArrayBuffer>
}

export type ImageFetch = (
  url: string,
  init: { signal: AbortSignal; redirect: 'error' },
) => Promise<ImageFetchResponse>

export interface CcuImageCacheOptions {
  readonly dir: string
  readonly logger: IScopedLogger
  readonly fetchImpl?: ImageFetch
  readonly now?: () => number
  readonly maxFiles?: number
}

function isPng(bytes: Uint8Array): boolean {
  return PNG_MAGIC.every((b, i) => bytes[i] === b)
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}

export class CcuImageCache {
  private opts: CcuImageCacheOptions | null = null
  private readonly cached = new Set<string>()
  private readonly retryAt = new Map<string, number>()
  private readonly inFlight = new Map<string, Promise<void>>()

  /** Point the cache at its directory (the addon's data dir); until then every ref is null. */
  configure(opts: CcuImageCacheOptions): void {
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

  /**
   * The hub-relative URL of a cached picture; otherwise null, and a download from the CCU at `baseUrl`
   * (`http(s)://host`) is started (bounded). `baseUrl` null = the CCU's address is unknown: nothing starts.
   */
  refFor(addonId: string, type: string | null | undefined, baseUrl: string | null): string | null {
    const opts = this.opts
    const key = imageKeyOf(type)
    if (opts === null || key === null) return null
    if (this.cached.has(key)) return `/addon/${addonId}/${CCU_IMAGE_PREFIX}/${key}.png`
    if (baseUrl === null) return null
    const now = (opts.now ?? Date.now)()
    if (this.inFlight.has(key) || this.inFlight.size >= MAX_IN_FLIGHT) return null
    if ((this.retryAt.get(key) ?? 0) > now) return null
    this.retryAt.set(key, now + CCU_IMAGE_RETRY_MS)
    const run = this.download(opts, key, baseUrl).finally(() => this.inFlight.delete(key))
    this.inFlight.set(key, run)
    return null
  }

  /** Resolves when every download started so far has finished (tests, shutdown). */
  async idle(): Promise<void> {
    await Promise.all([...this.inFlight.values()])
  }

  private async fetchFirst(
    opts: CcuImageCacheOptions,
    key: string,
    baseUrl: string,
  ): Promise<Uint8Array> {
    const fetchImpl: ImageFetch = opts.fetchImpl ?? ((u, init) => fetch(u, init))
    const tried: string[] = []
    for (const path of ccuImageCandidates(key)) {
      try {
        const res = await fetchImpl(`${baseUrl}${path}`, {
          signal: AbortSignal.timeout(CCU_IMAGE_FETCH_TIMEOUT_MS),
          redirect: 'error',
        })
        if (!res.ok) {
          tried.push(`${path}: HTTP ${res.status}`)
          continue
        }
        const declared = Number(res.headers?.get('content-length') ?? Number.NaN)
        if (Number.isFinite(declared) && declared > CCU_IMAGE_MAX_BYTES) {
          tried.push(`${path}: ${declared} bytes`)
          continue
        }
        const bytes = new Uint8Array(await res.arrayBuffer())
        if (bytes.byteLength === 0 || bytes.byteLength > CCU_IMAGE_MAX_BYTES || !isPng(bytes)) {
          tried.push(`${path}: not a usable PNG`)
          continue
        }
        return bytes
      } catch (err: unknown) {
        tried.push(`${path}: ${errMsg(err)}`)
      }
    }
    throw new Error(`no picture at the CCU (${tried.join('; ')})`)
  }

  private async download(opts: CcuImageCacheOptions, key: string, baseUrl: string): Promise<void> {
    try {
      const bytes = await this.fetchFirst(opts, key, baseUrl)
      const target = join(opts.dir, `${key}.png`)
      const tmp = `${target}.tmp`
      await writeFile(tmp, bytes)
      await rename(tmp, target)
      this.cached.add(key)
      this.retryAt.delete(key)
      await this.evict(opts)
    } catch (err: unknown) {
      opts.logger.warn(
        'homematic: a device type picture could not be fetched from the CCU; retried later',
        {
          meta: { key, error: errMsg(err), retryInMs: CCU_IMAGE_RETRY_MS },
        },
      )
    }
  }

  /** Keep the newest `maxFiles` pictures; the oldest by modification time go first. */
  private async evict(opts: CcuImageCacheOptions): Promise<void> {
    const max = opts.maxFiles ?? CCU_IMAGE_MAX_FILES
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
    return dataPlane.serve({ prefix: CCU_IMAGE_PREFIX, access: 'viewer', handler: this.handler })
  }

  /** The data-plane handler: `GET /<type>.png`, from the cache only (a request never fetches). */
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
      opts.logger.warn('homematic: a cached device type picture could not be read', {
        meta: { key, error: errMsg(err) },
      })
      this.cached.delete(key)
      res.writeHead(404).end()
    }
  }
}

/** The process-wide cache: the device list reads it, the addon configures it. */
export const ccuImages = new CcuImageCache()
