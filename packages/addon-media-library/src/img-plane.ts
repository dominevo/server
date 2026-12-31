import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import {
  createLimiter,
  type FrameGrabber,
  type ImageSource,
  LimiterFullError,
} from './image-source.js'
import { type ImageKind, isImageKind } from './item-details.js'
import { hashKey, isItemId } from './naming.js'
import type { PersonPlaneHandler } from './plane-access.js'
import { resolveServable } from './servable.js'
import {
  httpRemoteFetch,
  IMAGE_TIMEOUT_MS,
  MAX_IMAGE_BYTES,
  type RemoteFetch,
  readCapped,
} from './remote-fetch.js'
import type { ArrSourceSettings } from './settings.js'

const FAILED_GRAB_TTL_MS = 30 * 60_000
const FAILED_GRAB_MAX = 500

export type ImageFetch = (url: string, apiKey: string) => Promise<Buffer>

/** The real fetch: the key travels in a header, a redirect is never followed, the body is size-capped as it streams. */
export const httpImageFetch: ImageFetch = async (url, apiKey) => {
  const response = await fetch(url, {
    headers: { 'X-Api-Key': apiKey },
    redirect: 'manual',
    signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
  })
  if (response.status >= 300 && response.status < 400) {
    throw new Error(
      `redirect refused (HTTP ${response.status}): the key is never sent to another URL`,
    )
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return readCapped(response, MAX_IMAGE_BYTES)
}

export { httpRemoteFetch, type RemoteFetch }

export interface ImagePlaneDeps {
  /** Candidates in order of preference, none when `userId` may not see the item; the first that yields an image wins. */
  readonly source: (
    itemId: string,
    which: ImageKind,
    userId: string,
  ) => Promise<readonly ImageSource[]>
  readonly fetchRemote: RemoteFetch
  /** The folders a local image may live in; with none, no local image is served. */
  readonly roots?: () => Promise<readonly string[]>
  readonly arrSource: (sourceId: string) => Promise<ArrSourceSettings | null>
  readonly cacheDir: string
  readonly fetchImage: ImageFetch
  readonly grabFrame: FrameGrabber
  /** How many frames are cut at once; default 2. */
  readonly grabConcurrency?: number
  /** How many grabs may wait for a slot; beyond it a request is refused at once. Default 32. */
  readonly grabQueueLimit?: number
  /** The clock, for the failure memory. */
  readonly now?: () => number
  readonly logger: IScopedLogger
}

type ImageType = 'image/jpeg' | 'image/png' | 'image/webp'

function typeOf(bytes: Buffer): ImageType | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  if (bytes.length > 8 && bytes.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png'
  if (bytes.length > 12 && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

/**
 * The remote URL of an arr cover: a path on the arr's own origin, or an absolute URL that already
 * IS on that origin (the arr app answers plain http on a LAN). Never another host, port or scheme,
 * and never a URL that carries credentials.
 */
export function coverUrl(source: ArrSourceSettings, path: string): string | null {
  if (/^https?:\/\//i.test(path)) {
    const absolute = URL.canParse(path) ? new URL(path) : null
    const own = new URL(source.baseUrl)
    return absolute !== null &&
      absolute.origin === own.origin &&
      absolute.username === '' &&
      absolute.password === ''
      ? absolute.toString()
      : null
  }
  if (!path.startsWith('/') || path.startsWith('//')) return null
  const base = new URL(source.baseUrl)
  const url = new URL(`${source.baseUrl}${path}`)
  return url.origin === base.origin ? url.toString() : null
}

function end(res: ServerResponse, status: number): void {
  res.writeHead(status, { 'Content-Length': 0 })
  res.end()
}

/** Run `start` once for the requests that name `key` at the same time. */
async function shared<T>(
  flights: Map<string, Promise<T>>,
  key: string,
  start: () => Promise<T>,
): Promise<T> {
  const running = flights.get(key)
  if (running !== undefined) return running
  const flight = start()
  flights.set(key, flight)
  try {
    return await flight
  } finally {
    flights.delete(key)
  }
}

/** An image's bytes and their type; `null` when no source yields one. */
export type ImageLoader = (
  itemId: string,
  which: ImageKind,
  sources: readonly ImageSource[],
) => Promise<LoadedImage | null>

export interface LoadedImage {
  readonly bytes: Buffer
  readonly contentType: ImageType
}

/** Reads an image from the first source that yields one, and caches on disk what it fetched. One load at a time per image. */
export function createImageLoader(deps: Omit<ImagePlaneDeps, 'source'>): ImageLoader {
  const inFlight = new Map<string, Promise<Buffer | null>>()

  const now = deps.now ?? Date.now
  /** key → when the failure is forgotten: a transient failure retries, and the set is bounded. */
  const failedGrabs = new Map<string, number>()
  const hasFailed = (key: string): boolean => {
    const until = failedGrabs.get(key)
    if (until === undefined) return false
    if (until > now()) return true
    failedGrabs.delete(key)
    return false
  }
  const rememberFailure = (key: string): void => {
    failedGrabs.delete(key)
    failedGrabs.set(key, now() + FAILED_GRAB_TTL_MS)
    for (const oldest of failedGrabs.keys()) {
      if (failedGrabs.size <= FAILED_GRAB_MAX) break
      failedGrabs.delete(oldest)
    }
  }
  const limitGrabs = createLimiter(deps.grabConcurrency ?? 2, deps.grabQueueLimit ?? 32)

  /** A sidecar image is read only from inside a configured root, symlinks resolved, and only up to the size cap. */
  const readLocal = async (
    path: string,
    tags: { readonly itemId: string },
  ): Promise<Buffer | null> => {
    const real = await resolveServable(path, (await deps.roots?.()) ?? [])
    if (real === null) {
      deps.logger.warn('image refused: outside the configured folders', {
        tags,
        meta: { reason: 'outside-roots' },
      })
      return null
    }
    if ((await stat(real)).size > MAX_IMAGE_BYTES) throw new Error('image too large')
    return readFile(real)
  }

  const produce = async (
    found: Exclude<ImageSource, { readonly kind: 'local' }>,
    tags: { readonly itemId: string },
  ): Promise<Buffer | null> => {
    if (found.kind === 'frame') {
      return limitGrabs(() => deps.grabFrame(found.filePath, found.durationMs))
    }
    if (found.kind === 'remote') return deps.fetchRemote(found.url)
    const arr = await deps.arrSource(found.sourceId)
    const url = arr === null ? null : coverUrl(arr, found.path)
    if (arr === null || url === null) {
      deps.logger.warn('image skipped: no usable source', {
        tags,
        meta: { reason: arr === null ? 'source-off' : 'foreign-origin' },
      })
      return null
    }
    return deps.fetchImage(url, arr.apiKey)
  }

  const load = async (
    itemId: string,
    which: ImageKind,
    sources: readonly ImageSource[],
  ): Promise<Buffer | null> => {
    for (const found of sources) {
      const bytes = await loadOne(itemId, which, found)
      if (bytes !== null) return bytes
    }
    return null
  }

  const loadOne = async (
    itemId: string,
    which: ImageKind,
    found: ImageSource,
  ): Promise<Buffer | null> => {
    const tags = { itemId }
    const origin =
      found.kind === 'arr'
        ? found.path
        : found.kind === 'remote'
          ? found.url
          : found.kind === 'local'
            ? found.path
            : `frame:${found.filePath}`
    if (found.kind === 'local') {
      // Already on this hub's disk: read in place every time, so a root removed from the settings stops serving it.
      try {
        const bytes = await readLocal(found.path, tags)
        return bytes !== null && typeOf(bytes) !== null ? bytes : null
      } catch (error) {
        deps.logger.warn('image fetch failed', {
          tags,
          meta: {
            reason: 'read-failed',
            error: error instanceof Error ? error.message : String(error),
          },
        })
        return null
      }
    }
    const key = hashKey(`${itemId}:${which}:${origin}`)
    if (hasFailed(key)) return null
    const cached = join(deps.cacheDir, key)
    try {
      const onDisk = await readFile(cached)
      if (typeOf(onDisk) !== null) return onDisk
      deps.logger.warn('cached image is not an image: dropped and fetched again', {
        tags,
        meta: { reason: 'cache-corrupt' },
      })
      await unlink(cached)
    } catch {
      // not cached yet, or just dropped
    }
    try {
      const bytes = await produce(found, tags)
      if (bytes === null) return null
      if (typeOf(bytes) === null) throw new Error('not an image')
      await mkdir(deps.cacheDir, { recursive: true })
      await writeFile(`${cached}.tmp`, bytes)
      await rename(`${cached}.tmp`, cached)
      return bytes
    } catch (error) {
      if (error instanceof LimiterFullError) {
        deps.logger.warn('frame grab refused', {
          tags,
          meta: { reason: 'queue-full' },
        })
        return null
      }
      if (found.kind === 'frame') rememberFailure(key)
      deps.logger.warn(found.kind === 'frame' ? 'frame grab failed' : 'image fetch failed', {
        tags,
        meta: {
          reason: found.kind === 'frame' ? 'grab-failed' : 'fetch-failed',
          error: error instanceof Error ? error.message : String(error),
        },
      })
      return null
    }
  }

  return async (itemId, which, sources) => {
    // By the sources too: a request after a change of match never joins the load of the old picture.
    const flight = `${itemId}:${which}:${JSON.stringify(sources)}`
    const bytes = await shared(inFlight, flight, () => load(itemId, which, sources))
    const contentType = bytes === null ? null : typeOf(bytes)
    return bytes === null || contentType === null ? null : { bytes, contentType }
  }
}

/** The `img` plane: `GET /<itemId>/poster|fanart`, fetched from the arr once and cached on disk. */
export function createImagePlaneHandler(
  deps: ImagePlaneDeps,
  loadImage: ImageLoader = createImageLoader(deps),
): PersonPlaneHandler {
  /** One lookup at a time per person and image. */
  const lookups = new Map<string, Promise<readonly ImageSource[]>>()

  return async (req, res, userId) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(res, 405)
    const parts = ((req.url ?? '/').split('?')[0] ?? '/').replace(/^\//, '').split('/')
    const [rawId, which] = parts
    let itemId = ''
    try {
      itemId = decodeURIComponent(rawId ?? '')
    } catch {
      return end(res, 404)
    }
    if (parts.length !== 2 || !isItemId(itemId) || !isImageKind(which)) {
      deps.logger.warn('image request refused', {
        meta: { reason: 'bad-request' },
      })
      return end(res, 404)
    }
    // Asked for THIS person before the shared load: one who may not see the item never joins the
    // load of one who may.
    // By the whole address: a new picture address never joins the lookup of the old one.
    const sources = await shared(lookups, `${req.url ?? ''}:${userId}`, () =>
      deps.source(itemId, which, userId),
    )
    if (sources.length === 0) return end(res, 404)
    const image = await loadImage(itemId, which, sources)
    if (image === null) return end(res, 404)
    const { bytes, contentType } = image
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': bytes.length,
      'Cache-Control': 'private, max-age=86400',
    })
    res.end(req.method === 'HEAD' ? undefined : bytes)
  }
}
