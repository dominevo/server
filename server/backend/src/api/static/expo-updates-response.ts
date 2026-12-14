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

/**
 * The two OTA tracks (planning#1209). A viewer build asks for one with the
 * `expo-channel-name` header; only the exact value `beta` selects beta, anything
 * else (missing, `stable`, `production`, garbage) is stable. The slot is an enum
 * member, never the header text, so it cannot become a path segment by accident.
 */
export const OTA_SLOTS = ['beta', 'stable'] as const
export type OtaSlot = (typeof OTA_SLOTS)[number]

export function parseSlot(channelHeader: unknown): OtaSlot {
  return channelHeader === 'beta' ? 'beta' : 'stable'
}

/**
 * Where a slot's bundles live. `<root>/<slot>/<platform>/`; a hub still shipping
 * the old flat layout (`<root>/<platform>/manifest.json` and no slot directory)
 * serves that one bundle for both slots.
 */
function slotRoot(nativeRoot: string, slot: OtaSlot): string {
  const slotted = OTA_SLOTS.some((s) => fs.existsSync(path.join(nativeRoot, s)))
  return slotted ? path.join(nativeRoot, slot) : nativeRoot
}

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
  readonly slot: OtaSlot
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

/** Load `<nativeRoot>/<slot>/<platform>`; never throws, never reads the other slot. */
export function loadNativeBundle(
  nativeRoot: string,
  slot: OtaSlot,
  platform: NativePlatform,
): BundleLoad {
  const dir = path.join(slotRoot(nativeRoot, slot), platform)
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
      slot,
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
  readonly channelHeader?: unknown
}

export type ManifestOutcome =
  | {
      readonly kind: 'update'
      readonly status: 200
      readonly headers: Readonly<Record<string, string>>
      readonly body: Buffer
      readonly note: string
    }
  | {
      readonly kind: 'refusal'
      readonly status: 204 | 400
      readonly reason: string
      /** A 204 without `expo-protocol-version` is parsed as a manifest by the client. */
      readonly headers: Readonly<Record<string, string>>
    }

const PROTOCOL_HEADERS = {
  'expo-protocol-version': '1',
  'expo-sfv-version': '0',
  'cache-control': 'private, max-age=0',
} as const

/** Headers of a bare "no update" answer: the client reads a 204 as such only with them. */
export const NO_UPDATE_HEADERS: Readonly<Record<string, string>> = PROTOCOL_HEADERS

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
      headers: NO_UPDATE_HEADERS,
      reason: 'bad or missing expo-platform header',
    }
  }
  if (typeof request.runtimeHeader !== 'string' || request.runtimeHeader.length === 0) {
    return {
      kind: 'refusal',
      status: 400,
      headers: NO_UPDATE_HEADERS,
      reason: 'missing expo-runtime-version header',
    }
  }
  const slot = parseSlot(request.channelHeader)
  const served = `slot ${slot}, channel header ${JSON.stringify(request.channelHeader ?? null)}`
  const loaded = loadNativeBundle(nativeRoot, slot, platform)
  if (!loaded.ok) {
    return {
      kind: 'refusal',
      status: 204,
      headers: NO_UPDATE_HEADERS,
      reason: `${loaded.reason} (${platform}, ${served}): ${loaded.detail}`,
    }
  }
  const { bundle } = loaded
  if (bundle.runtimeVersion !== request.runtimeHeader) {
    return {
      kind: 'refusal',
      status: 204,
      headers: NO_UPDATE_HEADERS,
      reason: `runtime mismatch (${platform}, ${served}): client ${request.runtimeHeader}, bundle ${bundle.runtimeVersion}`,
    }
  }
  const { contentType, body } = buildManifestMultipart(bundle, boundary)
  return {
    kind: 'update',
    status: 200,
    headers: { ...PROTOCOL_HEADERS, 'content-type': contentType },
    body,
    note: `served ${platform} ${bundle.runtimeVersion} from ${served}`,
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
 * Resolve an asset key against the manifests of the platforms. Only a key a
 * manifest NAMES is served, so a traversal attempt matches nothing; the charset
 * check refuses it earlier and says so.
 *
 * The asset request carries no reliable slot (the manifest's urls are relative
 * and signed, so they cannot name one). A key is a content hash, so the same key
 * is the same bytes in either slot: the requested slot (the header when the
 * client resent it, else stable) is searched first, then the other. A key
 * only the other slot names was never offered to this client by its manifest.
 */
export function resolveNativeAsset(
  nativeRoot: string,
  key: string,
  channelHeader?: unknown,
): AssetOutcome {
  if (!ASSET_KEY_RE.test(key) || key === '.' || key === '..') {
    return {
      kind: 'refusal',
      reason: `refused asset key ${JSON.stringify(key)}`,
    }
  }
  const first = parseSlot(channelHeader)
  const order: readonly OtaSlot[] = first === 'beta' ? ['beta', 'stable'] : ['stable', 'beta']
  for (const slot of order) {
    for (const platform of NATIVE_PLATFORMS) {
      const loaded = loadNativeBundle(nativeRoot, slot, platform)
      if (!loaded.ok) continue
      const contentType = loaded.bundle.contentTypeByKey.get(key)
      if (contentType === undefined) continue
      const absPath = path.join(loaded.bundle.dir, 'assets', key)
      if (fs.existsSync(absPath)) return { kind: 'asset', absPath, contentType }
    }
  }
  return { kind: 'refusal', reason: `unknown asset ${key}` }
}

export const IMMUTABLE_ASSET_CACHE = 'public, max-age=31536000, immutable'
