import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Where the build writes the native Admin app, relative to the package root; these are the `rn-plugin` entry's assets. */
export const PLUGIN_NATIVE_ASSET = 'dist/rn-app/index.native.js'
export const PLUGIN_WEB_ASSET = 'dist/rn-app/index.web.js'

/**
 * The cache key of the built plugin: the package version plus a hash of both bundles, so a rebuild
 * of the same package version still reaches a device that cached the old one. `null` when the
 * bundles are not built (a dev checkout): the native app is then not declared.
 */
export function readPluginVersion(packageDir: string): string | null {
  const native = join(packageDir, PLUGIN_NATIVE_ASSET)
  const web = join(packageDir, PLUGIN_WEB_ASSET)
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
