import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { EgressLogger } from './egress-logger.js'

/**
 * The wireproxy build a node runs, pinned: a version and a sha256 per OS/arch. The tarball is
 * verified BEFORE a byte of it is unpacked. Linux x64 and arm64 only (planning#858 P1): every other
 * platform is refused by name, never given a guess.
 */
export type WireproxyTarget = 'linux-x64' | 'linux-arm64'

export interface WireproxyPin {
  readonly version: string
  readonly baseUrl: string
  readonly assets: Readonly<
    Record<WireproxyTarget, { readonly file: string; readonly sha256: string }>
  >
}

export const WIREPROXY_PIN: WireproxyPin = {
  version: 'v1.1.3',
  baseUrl: 'https://github.com/windtf/wireproxy/releases/download/v1.1.3',
  assets: {
    'linux-x64': {
      file: 'wireproxy_linux_amd64.tar.gz',
      sha256: 'e88c1d090740373fc606c1bafd81d9a5eadc642cce5667616e20e9d7a444f51c',
    },
    'linux-arm64': {
      file: 'wireproxy_linux_arm64.tar.gz',
      sha256: '370e00bd2167960d1ecd1c3c1439715bbaa94a0a110a2040468670c9af6021b6',
    },
  },
}

/** The platform has no pinned wireproxy build; the message names it. */
export class UnsupportedWireproxyPlatformError extends Error {
  constructor(
    readonly platform: string,
    readonly arch: string,
  ) {
    super(
      `VPN routes are not supported on ${platform}/${arch} yet: wireproxy is pinned for linux x64 and linux arm64 only`,
    )
    this.name = 'UnsupportedWireproxyPlatformError'
  }
}

/** The pinned build for a platform, or a refusal that names it. */
export function resolveWireproxyTarget(platform: string, arch: string): WireproxyTarget {
  if (platform === 'linux' && arch === 'x64') return 'linux-x64'
  if (platform === 'linux' && arch === 'arm64') return 'linux-arm64'
  throw new UnsupportedWireproxyPlatformError(platform, arch)
}

/** The downloaded tarball did not match its pinned sha256: nothing is unpacked or kept. */
export class WireproxyChecksumError extends Error {
  constructor(file: string) {
    super(`the downloaded ${file} does not match its pinned sha256; it was discarded`)
    this.name = 'WireproxyChecksumError'
  }
}

export type DownloadBytes = (url: string) => Promise<Buffer>

const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024

export const defaultDownload: DownloadBytes = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000), redirect: 'follow' })
  if (!res.ok) throw new Error(`${new URL(url).host} answered HTTP ${res.status}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length > MAX_DOWNLOAD_BYTES) throw new Error('the download is larger than expected')
  return bytes
}

/** A NUL-terminated tar header field. */
function tarString(field: Buffer): string {
  const end = field.indexOf(0)
  return field.subarray(0, end < 0 ? field.length : end).toString('utf8')
}

/** The first regular file called `wanted` in a tar stream (ustar headers, no extensions needed). */
export function extractFromTar(tar: Buffer, wanted: string): Buffer | null {
  let offset = 0
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every((b) => b === 0)) return null
    const name = tarString(header.subarray(0, 100))
    const size = Number.parseInt(tarString(header.subarray(124, 136)).trim() || '0', 8)
    const type = String.fromCharCode(header[156] ?? 0)
    const body = offset + 512
    if ((type === '0' || type === '\0') && path.posix.basename(name) === wanted) {
      return tar.subarray(body, body + size)
    }
    offset = body + Math.ceil(size / 512) * 512
  }
  return null
}

export interface EnsureWireproxyOptions {
  /** `<dataDir>/bin`: the binary lands at `<binDir>/wireproxy`. */
  readonly binDir: string
  readonly platform: string
  readonly arch: string
  readonly download?: DownloadBytes
  /** Specs pin a build they can produce; production uses {@link WIREPROXY_PIN}. */
  readonly pin?: WireproxyPin
  readonly logger: EgressLogger
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/**
 * The path of a pinned wireproxy on this node, fetched on first use. A binary already in place is
 * reused only when its sidecar names the same pin AND the sha256 of the file itself still matches
 * what was written; anything else is fetched again.
 */
export async function ensureWireproxyBinary(opts: EnsureWireproxyOptions): Promise<string> {
  const target = resolveWireproxyTarget(opts.platform, opts.arch)
  const pin = opts.pin ?? WIREPROXY_PIN
  const asset = pin.assets[target]
  const binary = path.join(opts.binDir, 'wireproxy')
  const sidecar = path.join(opts.binDir, 'wireproxy.pin')
  const pinLine = `${pin.version} ${asset.sha256}`

  const have = await fs.readFile(sidecar, 'utf8').catch(() => null)
  if (have !== null) {
    const [pin, fileSha] = have.trim().split('\n')
    const bytes = await fs.readFile(binary).catch(() => null)
    if (pin === pinLine && bytes !== null && fileSha === sha256(bytes)) return binary
  }

  const download = opts.download ?? defaultDownload
  const url = `${pin.baseUrl}/${asset.file}`
  opts.logger.info(`fetching wireproxy ${pin.version} (${target})`)
  const tarball = await download(url)
  if (sha256(tarball) !== asset.sha256) throw new WireproxyChecksumError(asset.file)
  const exe = extractFromTar(gunzipSync(tarball), 'wireproxy')
  if (exe === null) throw new Error(`${asset.file} holds no wireproxy executable`)

  await fs.mkdir(opts.binDir, { recursive: true })
  const staging = `${binary}.${process.pid}.tmp`
  await fs.writeFile(staging, exe, { mode: 0o755 })
  await fs.rename(staging, binary)
  await fs.writeFile(sidecar, `${pinLine}\n${sha256(exe)}\n`)
  return binary
}
