/**
 * The digests of the files an app's entry names, read by the hub from the files it serves (D1297).
 * An addon has no say in them.
 */
import type { AppAssetDigest, AppDeclaration, AppEntry, AppInfo } from '@dominevo/types'
import type { AppsLogger } from './aggregate-apps.js'

/** The list never waits longer than this for a file; the read goes on and the next list has it. */
export const APP_ASSET_TIMEOUT_MS = 1_000

const MAX_LOGGED_FAILURES = 256

export interface AppAssetStamperDeps {
  readonly logger: AppsLogger
  /** The file the asset route serves for that path, or `null` when it serves none. */
  readonly fileOf: (addonId: string, asset: string) => string | null
  readonly digestOf: (file: string) => Promise<AppAssetDigest>
  readonly timeoutMs?: number
}

/** Every asset path an entry names, stable build first, exactly as it spells it. */
export function assetPathsOf(entry: AppEntry): readonly string[] {
  if (entry.kind !== 'rn-plugin') return []
  const beta = entry.beta === undefined ? [] : [entry.beta.native, entry.beta.web]
  const stable = 'native' in entry ? [entry.native, entry.web] : []
  const paths = [...new Set([...stable, ...beta])]
  if (paths.length === 0) throw new Error('the entry names no build')
  return paths
}

/** Stable per cause, so the same failure reads the same on every list. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  return 'code' in error && typeof error.code === 'string' ? error.code : error.message
}

/** The declaration without an `assets` its addon may have put there. */
function withoutAssets(app: AppDeclaration & { readonly assets?: unknown }): AppDeclaration {
  const { assets: _ignored, ...declared } = app
  return declared
}

export class AppAssetStamper {
  /** The last logged reason per addon and file or entry; dropped once it is right again. */
  private readonly loggedFailures = new Map<string, string>()

  constructor(private readonly deps: AppAssetStamperDeps) {}

  stamp(apps: readonly AppInfo[]): Promise<readonly AppInfo[]> {
    return Promise.all(apps.map((info) => this.stampOne(info)))
  }

  private async stampOne(info: AppInfo): Promise<AppInfo> {
    const { assets: _ignored, ...rest } = info
    const bare: AppInfo = { ...rest, app: withoutAssets(info.app) }
    const paths = this.pathsOf(info)
    if (paths.length === 0) return bare
    const read = await Promise.all(
      paths.map(async (asset) => ({ asset, digest: await this.read(info.addonId, asset) })),
    )
    const assets = Object.fromEntries(
      read.flatMap(({ asset, digest }) => (digest === null ? [] : [[asset, digest] as const])),
    )
    return { ...bare, assets }
  }

  /** Nothing upstream checks a declaration: one with a broken entry must cost only its own digests. */
  private pathsOf({ addonId, app }: AppInfo): readonly string[] {
    const key = `${addonId}\0entry\0${app.id}`
    try {
      const paths = assetPathsOf(app.entry)
      if (paths.some((asset) => typeof asset !== 'string')) {
        throw new Error('an asset path is not a string')
      }
      this.loggedFailures.delete(key)
      return paths
    } catch (error) {
      const reason = reasonOf(error)
      this.logOnce(key, reason, 'app entry is malformed, its files have no digest', {
        addonId,
        appId: app.id,
        reason,
      })
      return []
    }
  }

  private async read(addonId: string, asset: string): Promise<AppAssetDigest | null> {
    const key = `${addonId}\0${asset}`
    try {
      const file = this.deps.fileOf(addonId, asset)
      if (file === null) throw new Error('the hub serves no such file')
      const digest = await this.withinTime(this.deps.digestOf(file))
      this.loggedFailures.delete(key)
      return digest
    } catch (error) {
      const reason = reasonOf(error)
      this.logOnce(key, reason, 'app asset has no digest', { addonId, asset, reason })
      return null
    }
  }

  private async withinTime(digest: Promise<AppAssetDigest>): Promise<AppAssetDigest> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('not read in time')),
        this.deps.timeoutMs ?? APP_ASSET_TIMEOUT_MS,
      )
    })
    try {
      return await Promise.race([digest, late])
    } finally {
      clearTimeout(timer)
    }
  }

  private logOnce(
    key: string,
    reason: string,
    message: string,
    meta: Readonly<Record<string, unknown>>,
  ): void {
    if (this.loggedFailures.get(key) === reason) return
    this.loggedFailures.delete(key)
    this.loggedFailures.set(key, reason)
    for (const oldest of this.loggedFailures.keys()) {
      if (this.loggedFailures.size <= MAX_LOGGED_FAILURES) break
      this.loggedFailures.delete(oldest)
    }
    this.deps.logger.warn(message, { meta })
  }
}
