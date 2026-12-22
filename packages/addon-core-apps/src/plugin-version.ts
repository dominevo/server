import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Where the build writes one app's bundle, relative to the package root; also the `rn-plugin` entry's asset paths. */
export function bundleAssets(appId: string): { readonly native: string; readonly web: string } {
  return {
    native: `dist/rn-app/${appId}/index.native.js`,
    web: `dist/rn-app/${appId}/index.web.js`,
  }
}

/**
 * The cache key of one app's built bundle: the package version plus a hash of its two files, so a rebuild
 * of the same package version still reaches a device that cached the old one. Each app is hashed on its
 * own, so rebuilding Calendar does not move Intercom's key. `null` when the bundle is not built.
 */
export function readBundleVersion(packageDir: string, appId: string): string | null {
  const assets = bundleAssets(appId)
  const native = join(packageDir, assets.native)
  const web = join(packageDir, assets.web)
  if (!existsSync(native) || !existsSync(web)) return null
  const pkg: unknown = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
  const version =
    typeof pkg === 'object' && pkg !== null && 'version' in pkg && typeof pkg.version === 'string'
      ? pkg.version
      : '0'
  const hash = createHash('sha256')
    .update(readFileSync(native))
    .update(readFileSync(web))
    .digest('hex')
    .slice(0, 12)
  return `${version}+${hash}`
}
