/**
 * expo-updates-response — the hub half of Expo Updates protocol v1 for the
 * native viewer (planning#821).
 *
 * The viewer CI builds one PRE-SIGNED bundle per platform and the viewer-pin
 * workflow stages it under `<orchestrator>/assets/viewer-native/<ios|android>/`:
 * `manifest.json` (the signed bytes), `manifest.sig` (base64 RSA-SHA256 of
 * those bytes) and `assets/<key>`. The hub holds NO signing key: it serves the
 * manifest bytes VERBATIM with the signature header the CI produced. Asset
 * urls in the manifest are relative (`assets/<key>`), so they resolve against
 * `/viewer/dominevo/_updates/manifest` to `/viewer/dominevo/_updates/assets/<key>`
 * and one bundle works behind any hub address.
 *
 * Everything here is pure (reads files, returns a response description); the
 * route wiring and the logging live in `main.ts`.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { z } from 'zod'

export const NATIVE_PLATFORMS = ['ios', 'android'] as const
export type NativePlatform = (typeof NATIVE_PLATFORMS)[number]

const ManifestAssetSchema = z.object({
  key: z.string(),
  contentType: z.string(),
})

const ManifestSchema = z.object({
  runtimeVersion: z.string(),
  launchAsset: ManifestAssetSchema,
  assets: z.array(ManifestAssetSchema),
})

/** One staged platform bundle: the signed bytes and what they name. */
export interface NativeBundle {
  readonly platform: NativePlatform
  readonly dir: string
  readonly manifestBytes: Buffer
  readonly signature: string
  readonly runtimeVersion: string
  readonly contentTypeByKey: ReadonlyMap<string, string>
}

export type BundleRefusal = 'no-bundle' | 'unreadable-bundle'

export type BundleLoad =
  | { readonly ok: true; readonly bundle: NativeBundle }
  | {
      readonly ok: false
      readonly reason: BundleRefusal
      readonly detail: string
    }

export function parsePlatform(value: unknown): NativePlatform | null {
  return NATIVE_PLATFORMS.find((p) => p === value) ?? null
}

interface CachedBundle {
  readonly stamp: string
  readonly bundle: NativeBundle
}

/**
 * Parsed bundles per directory, valid while the stamp holds: the manifest's size
 * and mtime plus the signature TEXT. The mtime alone is not enough: npm pins every
 * packed file to 1985-10-26, so two releases deployed through the orchestrator
 * share it, and the first one read was served until the hub restarted. A new
 * release always carries a new signature, and the file is a few hundred bytes.
 */
const bundleCache = new Map<string, CachedBundle>()

/** Load `<nativeRoot>/<platform>`; never throws. */
export function loadNativeBundle(nativeRoot: string, platform: NativePlatform): BundleLoad {
  const dir = path.join(nativeRoot, platform)
  const manifestPath = path.join(dir, 'manifest.json')
  const sigPath = path.join(dir, 'manifest.sig')
  let stamp: string
  try {
    const manifestStat = fs.statSync(manifestPath)
    stamp = `${manifestStat.size}:${manifestStat.mtimeMs}:${fs.readFileSync(sigPath, 'utf8').trim()}`
  } catch {
    bundleCache.delete(dir)
    return {
      ok: false,
      reason: 'no-bundle',
      detail: `no manifest.json + manifest.sig in ${dir}`,
    }
  }
  const cached = bundleCache.get(dir)
  if (cached !== undefined && cached.stamp === stamp) return { ok: true, bundle: cached.bundle }
  try {
    const manifestBytes = fs.readFileSync(manifestPath)
    const signature = fs.readFileSync(sigPath, 'utf8').trim()
    const manifest = ManifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')))
    if (signature.length === 0) throw new Error('empty manifest.sig')
    const contentTypeByKey = new Map<string, string>()
    for (const asset of [manifest.launchAsset, ...manifest.assets]) {
      contentTypeByKey.set(asset.key, asset.contentType)
    }
    const bundle: NativeBundle = {
      platform,
      dir,
      manifestBytes,
      signature,
      runtimeVersion: manifest.runtimeVersion,
      contentTypeByKey,
    }
    bundleCache.set(dir, { stamp, bundle })
    return { ok: true, bundle }
  } catch (error) {
    bundleCache.delete(dir)
    const detail = error instanceof Error ? error.message : String(error)
    return { ok: false, reason: 'unreadable-bundle', detail }
  }
}

export interface ManifestRequest {
  readonly platformHeader: unknown
  readonly runtimeHeader: unknown
}

export type ManifestOutcome =
  | {
      readonly kind: 'update'
      readonly status: 200
      readonly headers: Readonly<Record<string, string>>
      readonly body: Buffer
    }
  | {
      readonly kind: 'refusal'
      readonly status: 204 | 400
      readonly reason: string
    }

const PROTOCOL_HEADERS = {
  'expo-protocol-version': '1',
  'expo-sfv-version': '0',
  'cache-control': 'private, max-age=0',
} as const

/** Header value for the signature the CI computed over `manifest.json`. */
export function expoSignatureHeader(signature: string): string {
  return `sig="${signature}", keyid="main", alg="rsa-v1_5-sha256"`
}

/** The multipart/mixed body with the manifest part, signed bytes verbatim. */
export function buildManifestMultipart(
  bundle: NativeBundle,
  boundary: string,
): { readonly contentType: string; readonly body: Buffer } {
  const head = [
    `--${boundary}`,
    'content-disposition: form-data; name="manifest"',
    'content-type: application/json',
    `expo-signature: ${expoSignatureHeader(bundle.signature)}`,
    '',
    '',
  ].join('\r\n')
  const body = Buffer.concat([
    Buffer.from(head, 'utf8'),
    bundle.manifestBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ])
  return { contentType: `multipart/mixed; boundary=${boundary}`, body }
}

/**
 * Answer a manifest request. A runtime this hub has no bundle for is "no
 * update" (204), never an error: the client keeps what it runs.
 */
export function answerManifest(
  nativeRoot: string,
  request: ManifestRequest,
  boundary: string,
): ManifestOutcome {
  const platform = parsePlatform(request.platformHeader)
  if (platform === null) {
    return {
      kind: 'refusal',
      status: 400,
      reason: 'bad or missing expo-platform header',
    }
  }
  if (typeof request.runtimeHeader !== 'string' || request.runtimeHeader.length === 0) {
    return {
      kind: 'refusal',
      status: 400,
      reason: 'missing expo-runtime-version header',
    }
  }
  const loaded = loadNativeBundle(nativeRoot, platform)
  if (!loaded.ok) {
    return {
      kind: 'refusal',
      status: 204,
      reason: `${loaded.reason} (${platform}): ${loaded.detail}`,
    }
  }
  const { bundle } = loaded
  if (bundle.runtimeVersion !== request.runtimeHeader) {
    return {
      kind: 'refusal',
      status: 204,
      reason: `runtime mismatch (${platform}): client ${request.runtimeHeader}, bundle ${bundle.runtimeVersion}`,
    }
  }
  const { contentType, body } = buildManifestMultipart(bundle, boundary)
  return {
    kind: 'update',
    status: 200,
    headers: { ...PROTOCOL_HEADERS, 'content-type': contentType },
    body,
  }
}

export type AssetOutcome =
  | {
      readonly kind: 'asset'
      readonly absPath: string
      readonly contentType: string
    }
  | { readonly kind: 'refusal'; readonly reason: string }

const ASSET_KEY_RE = /^[A-Za-z0-9._-]+$/

/**
 * Resolve an asset key against the manifests of both platforms. Only a key a
 * manifest NAMES is served, so a traversal attempt matches nothing; the
 * charset check refuses it earlier and says so.
 */
export function resolveNativeAsset(nativeRoot: string, key: string): AssetOutcome {
  if (!ASSET_KEY_RE.test(key) || key === '.' || key === '..') {
    return {
      kind: 'refusal',
      reason: `refused asset key ${JSON.stringify(key)}`,
    }
  }
  for (const platform of NATIVE_PLATFORMS) {
    const loaded = loadNativeBundle(nativeRoot, platform)
    if (!loaded.ok) continue
    const contentType = loaded.bundle.contentTypeByKey.get(key)
    if (contentType === undefined) continue
    const absPath = path.join(loaded.bundle.dir, 'assets', key)
    if (fs.existsSync(absPath)) return { kind: 'asset', absPath, contentType }
  }
  return { kind: 'refusal', reason: `unknown asset ${key}` }
}

export const IMMUTABLE_ASSET_CACHE = 'public, max-age=31536000, immutable'
