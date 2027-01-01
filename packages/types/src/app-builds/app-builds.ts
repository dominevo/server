/**
 * The builds of a native app inside an addon's package, as the `app-source` entry that names them
 * (planning#909). One directory per build: the app's own directory holds the stable one and its
 * `beta/` the beta, each with a `build.json` about its two bundles. A package built by hand holds
 * one build, in the stable place. Which build is which is decided by `app-tracks.json` at publish.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  type AppBetaBuild,
  AppBetaBuildSchema,
  type AppPluginEntry,
} from '../capabilities/app-source.cap.js'

export const APP_BUNDLE_FILES = { native: 'index.native.js', web: 'index.web.js' } as const
export const APP_BUILD_MANIFEST = 'build.json'
export const APP_BETA_DIR = 'beta'

/**
 * `build.json`. The build writes what the bundles ask for; the publish adds the version they keep,
 * and whoever signs adds `signature`, with an author's `publicKey` and `handovers`.
 */
export const AppBuildManifestSchema = AppBetaBuildSchema.pick({
  version: true,
  hostApi: true,
  nativeModules: true,
  signature: true,
  publicKey: true,
  handovers: true,
}).partial()
export type AppBuildManifest = z.infer<typeof AppBuildManifestSchema>

const PackageVersionSchema = z.object({ version: z.string() })

function readManifest(packageDir: string, path: string): AppBuildManifest {
  const file = join(packageDir, path)
  if (!existsSync(file)) return {}
  try {
    return AppBuildManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch (cause) {
    throw new Error(`${path} is not the description of an app build`, { cause })
  }
}

/** The label of a build made by hand: the package version, and a hash that moves with every rebuild. */
function versionOfBytes(packageDir: string, files: readonly string[]): string {
  const pkg = PackageVersionSchema.safeParse(
    JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')),
  )
  const hash = createHash('sha256')
  for (const file of files) hash.update(readFileSync(join(packageDir, file)))
  return `${pkg.success ? pkg.data.version : '0'}+${hash.digest('hex').slice(0, 12)}`
}

function readBuild(packageDir: string, dir: string, sourceHostApi: number): AppBetaBuild | null {
  const native = `${dir}/${APP_BUNDLE_FILES.native}`
  const web = `${dir}/${APP_BUNDLE_FILES.web}`
  if (![native, web].every((file) => existsSync(join(packageDir, file)))) return null
  const { version, hostApi, nativeModules, signature, publicKey, handovers } = readManifest(
    packageDir,
    `${dir}/${APP_BUILD_MANIFEST}`,
  )
  return {
    native,
    web,
    hostApi: hostApi ?? sourceHostApi,
    version: version ?? versionOfBytes(packageDir, [native, web]),
    ...(nativeModules === undefined ? {} : { nativeModules }),
    ...(signature === undefined ? {} : { signature }),
    ...(publicKey === undefined ? {} : { publicKey }),
    ...(handovers === undefined ? {} : { handovers }),
  }
}

/**
 * The entry of the app built into `appDir` (relative to the package root, `dist/rn-app`), or `null`
 * when no build is there. `sourceHostApi` is the host API of the addon's own source, for a build
 * whose `build.json` does not say.
 */
export function readAppEntry(
  packageDir: string,
  appDir: string,
  sourceHostApi: number,
): AppPluginEntry | null {
  const stable = readBuild(packageDir, appDir, sourceHostApi)
  const beta = readBuild(packageDir, `${appDir}/${APP_BETA_DIR}`, sourceHostApi)
  if (stable === null) return beta === null ? null : { kind: 'rn-plugin', beta }
  const promoted = beta === null || beta.version === stable.version
  return { kind: 'rn-plugin', ...stable, ...(promoted ? {} : { beta }) }
}
