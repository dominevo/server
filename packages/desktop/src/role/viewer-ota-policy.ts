/**
 * The decisions of the viewer OTA (planning#1109), all pure: is a hub manifest
 * well formed, is it worth downloading, which files of it are already on disk,
 * and whether a freshly applied bundle has to be taken back. The IO lives in
 * `viewer-ota.ts`; nothing here touches a disk, a clock or the network.
 */

/** One file of a viewer export, as the hub's `viewer-manifest.json` lists it. */
export interface ViewerManifestFile {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

export interface ViewerManifest {
  readonly version: string
  /** The minimum `DESKTOP_BRIDGE_API` the bundle needs; a manifest without one needs 1. */
  readonly bridgeContract: number
  readonly files: readonly ViewerManifestFile[]
}

export type ManifestParse =
  | { readonly ok: true; readonly manifest: ViewerManifest }
  | { readonly ok: false; readonly reason: string }

const SHA256 = /^[0-9a-f]{64}$/i

/** A JSON object as a string-keyed record, or null; no cast, the entries are re-read. */
export function toRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  return Object.fromEntries(Object.entries(raw))
}

/** A manifest path names a file INSIDE the export: relative, no traversal, no odd characters. */
export function isSafeRelativePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
    return false
  }
  if (/^[A-Za-z]:/.test(path)) return false
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

function parseFile(raw: unknown): ViewerManifestFile | string {
  const record = toRecord(raw)
  if (record === null) return 'a file entry is not an object'
  const { path, size, sha256 } = record
  if (typeof path !== 'string' || !isSafeRelativePath(path)) {
    return `unsafe or missing file path ${JSON.stringify(path)}`
  }
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) {
    return `bad size for ${path}`
  }
  if (typeof sha256 !== 'string' || !SHA256.test(sha256)) return `bad sha256 for ${path}`
  return { path, size, sha256: sha256.toLowerCase() }
}

export function parseViewerManifest(raw: unknown): ManifestParse {
  const record = toRecord(raw)
  if (record === null) return { ok: false, reason: 'not an object' }
  const { version, bridgeContract, files } = record
  if (typeof version !== 'string' || parseVersion(version) === null) {
    return { ok: false, reason: `bad version ${JSON.stringify(version)}` }
  }
  let contract = 1
  if (bridgeContract !== undefined) {
    if (
      typeof bridgeContract !== 'number' ||
      !Number.isInteger(bridgeContract) ||
      bridgeContract < 1
    ) {
      return { ok: false, reason: `bad bridgeContract ${JSON.stringify(bridgeContract)}` }
    }
    contract = bridgeContract
  }
  if (!Array.isArray(files) || files.length === 0) return { ok: false, reason: 'no files' }
  const parsed: ViewerManifestFile[] = []
  const seen = new Set<string>()
  for (const entry of files) {
    const file = parseFile(entry)
    if (typeof file === 'string') return { ok: false, reason: file }
    if (seen.has(file.path)) return { ok: false, reason: `duplicate path ${file.path}` }
    seen.add(file.path)
    parsed.push(file)
  }
  const total = parsed.reduce((sum, file) => sum + file.size, 0)
  if (total > MAX_VIEWER_BUNDLE_BYTES) {
    return { ok: false, reason: `total size ${total} is above the ${MAX_VIEWER_BUNDLE_BYTES} cap` }
  }
  if (!seen.has('index.html')) return { ok: false, reason: 'no index.html' }
  return { ok: true, manifest: { version, bridgeContract: contract, files: parsed } }
}

/** `1.2.3` to `[1, 2, 3]`; null for anything that is not dot-separated integers. */
export function parseVersion(version: string): readonly number[] | null {
  if (!/^\d+(\.\d+)*$/.test(version)) return null
  return version.split('.').map(Number)
}

/** Negative, zero or positive like a sort comparator; null when either side is not a version. */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) return null
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

export type UpdateSkipReason =
  | 'not-newer'
  | 'already-pending'
  | 'blacklisted'
  | 'bridge-contract-too-new'

export type UpdateDecision =
  | { readonly action: 'download'; readonly version: string }
  | { readonly action: 'skip'; readonly reason: UpdateSkipReason; readonly detail: string }

export interface UpdateInput {
  readonly remote: ViewerManifest
  /** The version being served now: the active OTA copy, else the packed one. */
  readonly servedVersion: string
  readonly packedVersion: string | null
  readonly pendingVersion: string | null
  readonly blacklist: readonly string[]
  /** `DESKTOP_BRIDGE_API` of this shell. */
  readonly supportedContract: number
}

export function decideUpdate(input: UpdateInput): UpdateDecision {
  const { remote } = input
  if (input.blacklist.includes(remote.version)) {
    return {
      action: 'skip',
      reason: 'blacklisted',
      detail: `${remote.version} failed to start here before`,
    }
  }
  if (remote.bridgeContract > input.supportedContract) {
    return {
      action: 'skip',
      reason: 'bridge-contract-too-new',
      detail: `${remote.version} needs bridge ${remote.bridgeContract}, this shell speaks ${input.supportedContract}`,
    }
  }
  const baselines = [input.servedVersion, input.packedVersion].filter(
    (version): version is string => version !== null,
  )
  for (const baseline of baselines) {
    const order = compareVersions(remote.version, baseline)
    if (order === null || order <= 0) {
      return {
        action: 'skip',
        reason: 'not-newer',
        detail: `${remote.version} is not newer than ${baseline}`,
      }
    }
  }
  if (input.pendingVersion !== null) {
    const order = compareVersions(remote.version, input.pendingVersion)
    if (order !== null && order <= 0) {
      return {
        action: 'skip',
        reason: 'already-pending',
        detail: `${input.pendingVersion} is already waiting for a reload`,
      }
    }
  }
  return { action: 'download', version: remote.version }
}

export interface ManifestDiff {
  /** Files the disk does not have (or has with other bytes): fetch them. */
  readonly download: readonly ViewerManifestFile[]
  /** Files identical to the copy already on this machine: reuse them. */
  readonly reuse: readonly ViewerManifestFile[]
}

/** `haveSha256` maps a path to the sha256 of the copy the base bundle holds. */
export function diffManifest(
  remote: ViewerManifest,
  haveSha256: ReadonlyMap<string, string>,
): ManifestDiff {
  const download: ViewerManifestFile[] = []
  const reuse: ViewerManifestFile[] = []
  for (const file of remote.files) {
    if (haveSha256.get(file.path) === file.sha256) reuse.push(file)
    else download.push(file)
  }
  return { download, reuse }
}

/** The biggest export the shell will download; a manifest above it is refused. */
export const MAX_VIEWER_BUNDLE_BYTES = 256 * 1024 * 1024
/** The biggest manifest document the shell will buffer. */
export const MAX_VIEWER_MANIFEST_BYTES = 4 * 1024 * 1024

export const ROLLBACK_AFTER_MS = 20_000

export type RollbackVerdict = 'keep' | 'wait' | 'rollback'

export interface RollbackInput {
  readonly appliedAtMs: number
  readonly nowMs: number
  /** The page reached its ready signal. */
  readonly ready: boolean
  /** The page failed to load, or its renderer died. */
  readonly failed: boolean
  readonly timeoutMs?: number
}

export function decideRollback(input: RollbackInput): RollbackVerdict {
  if (input.ready) return 'keep'
  if (input.failed) return 'rollback'
  const timeout = input.timeoutMs ?? ROLLBACK_AFTER_MS
  return input.nowMs - input.appliedAtMs >= timeout ? 'rollback' : 'wait'
}

/**
 * Does this request ask for the viewer DOCUMENT (the thing a reload or a launch loads)?
 * Only `/` and `/index.html` count, and a main-frame navigation the shell can name.
 * An extensionless fetch (an API-looking path, a prefetch) never does.
 */
export function isDocumentRequest(requestUrl: string, destination?: string): boolean {
  try {
    const path = new URL(requestUrl).pathname
    if (path === '/' || path === '/index.html') return true
    return destination === 'document' && !(path.split('/').pop() ?? '').includes('.')
  } catch {
    return false
  }
}
