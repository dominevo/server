import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { AssetDigests } from './asset-digests'

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json',
  '.webp': 'image/webp',
  // An addon's React Native plugin bundle (`rn-plugin` app entry) is evaluated by the viewer.
  '.js': 'application/javascript; charset=utf-8',
}

/**
 * Icons and manifests keep the same URL when an addon changes them, so they
 * revalidate on every use (ETag, 304) — an HTTP stack that honoured a day of
 * max-age (iOS NSURLCache) showed the old icon after an update. A `.js`
 * plugin bundle is keyed by its version on the device, so it keeps the day.
 */
const REVALIDATED_EXTENSIONS: ReadonlySet<string> = new Set([
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.json',
])

const DAY_CACHE_CONTROL = 'public, max-age=86400'
const REVALIDATE_CACHE_CONTROL = 'no-cache'
/** The URL names the bytes, so they never change under it. */
const PINNED_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const SHA256_HEX = /^[0-9a-f]{64}$/

export interface AddonAssetResponse {
  readonly status: 200 | 304 | 400 | 409
  readonly headers: Readonly<Record<string, string>>
  /** Absent on a 304. */
  readonly body?: Buffer
}

export function addonAssetContentType(ext: string): string {
  return CONTENT_TYPES[ext.toLowerCase()] ?? 'application/octet-stream'
}

function strongEtag(body: Buffer): string {
  return `"${createHash('sha1').update(body).digest('hex')}"`
}

function matchesEtag(ifNoneMatch: string | undefined, etag: string): boolean {
  if (ifNoneMatch === undefined) return false
  return ifNoneMatch
    .split(',')
    .map((candidate) => candidate.trim())
    .some((candidate) => candidate === '*' || candidate === etag)
}

/** Reads an already-authorised asset file and decides the response (policy only; path checks stay in the route). */
export function readAddonAssetResponse(
  filePath: string,
  ifNoneMatch: string | undefined,
): AddonAssetResponse {
  const ext = path.extname(filePath).toLowerCase()
  const body = fs.readFileSync(filePath)
  const base = { 'content-type': addonAssetContentType(ext) }
  if (!REVALIDATED_EXTENSIONS.has(ext)) {
    return {
      status: 200,
      headers: { ...base, 'cache-control': DAY_CACHE_CONTROL },
      body,
    }
  }
  const etag = strongEtag(body)
  const headers = { ...base, 'cache-control': REVALIDATE_CACHE_CONTROL, etag }
  if (matchesEtag(ifNoneMatch, etag)) return { status: 304, headers }
  return { status: 200, headers, body }
}

function refusal(status: 400 | 409, reason: string, error: string): AddonAssetResponse {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    body: Buffer.from(JSON.stringify({ error, reason })),
  }
}

/**
 * The answer to `?sha256=`: those exact bytes, or a refusal (D1297). The memo only spares the read
 * of a file already known to be another build; the bytes that ARE sent are always hashed
 * themselves, because an update can replace the file between a check and the read.
 */
export async function readPinnedAddonAssetResponse(
  filePath: string,
  sha256: unknown,
  digests: Pick<AssetDigests, 'peek'>,
): Promise<AddonAssetResponse> {
  if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) {
    return refusal(400, 'invalid-sha256', 'sha256 must be 64 lowercase hex characters')
  }
  const mismatch = refusal(409, 'sha256-mismatch', 'The asset is not the build asked for')
  const known = await digests.peek(filePath)
  if (known !== null && known.sha256 !== sha256) return mismatch
  const body = await fs.promises.readFile(filePath)
  if (createHash('sha256').update(body).digest('hex') !== sha256) return mismatch
  return {
    status: 200,
    headers: {
      'content-type': addonAssetContentType(path.extname(filePath)),
      'cache-control': PINNED_CACHE_CONTROL,
    },
    body,
  }
}

/**
 * Where an addon's served assets live. Requests are resolved against `baseDir`
 * (the package directory, so a manifest icon `assets/<id>/icon.svg` keeps its
 * URL) but a file is served only when it sits under `confineDir`: the whole
 * package for an installed addon, `<systemDir>/assets/<addonId>/` for a builtin
 * (whose package is the entire framework closure).
 */
export interface AddonAssetRoot {
  baseDir: string
  confineDir: string
  /**
   * Relative to `confineDir`: a prefix ending in `/` or an exact file. Absent means
   * the whole confinement root. An installed addon lists only what a consumer
   * fetches (its icon, `assets/`, `dist/rn-app/`), never `package.json` or server code.
   */
  publicPaths?: readonly string[]
}

export type AddonAssetResolution =
  | { ok: true; file: string }
  | { ok: false; reason: 'invalid-path' | 'outside-root' | 'not-found' }

function isInside(root: string, file: string): boolean {
  return file === root || file.startsWith(root + path.sep)
}

/** Normalise and confine a request path; refuses traversal, absolute paths and symlink escape. */
export function resolveAddonAssetFile(
  root: AddonAssetRoot,
  assetPath: string,
): AddonAssetResolution {
  // `assetPath` is already decoded once by the router (find-my-way): never decode again.
  if (assetPath.includes('\0') || path.isAbsolute(assetPath)) {
    return { ok: false, reason: 'invalid-path' }
  }
  const confine = path.resolve(root.confineDir)
  const file = path.resolve(root.baseDir, assetPath)
  if (!isInside(confine, file)) return { ok: false, reason: 'outside-root' }
  if (root.publicPaths) {
    const rel = path.relative(confine, file).split(path.sep).join('/')
    const allowed = root.publicPaths.some((p) => (p.endsWith('/') ? rel.startsWith(p) : rel === p))
    if (!allowed) return { ok: false, reason: 'outside-root' }
  }
  let real: string
  try {
    real = fs.realpathSync(file)
  } catch {
    return { ok: false, reason: 'not-found' }
  }
  let realConfine = confine
  try {
    realConfine = fs.realpathSync(confine)
  } catch {
    return { ok: false, reason: 'not-found' }
  }
  if (!isInside(realConfine, real)) return { ok: false, reason: 'outside-root' }
  return { ok: true, file: real }
}
