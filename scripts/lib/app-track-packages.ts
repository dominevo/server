/**
 * The two moments `app-tracks.json` meets a package (planning#909):
 *
 *  - `assemblePackage`, in the publish run after the build: what was just built is the BETA of every
 *    tracked app, and the stable build is put back byte for byte from the version that carried it;
 *  - `repackPromotion`, for a promotion: the package as npm serves it, with the stable build of one app
 *    replaced and everything else untouched. Nothing is built, so nothing unreleased can come along.
 *
 * Bytes that do not have the digest the file names are refused, never published.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  APP_BETA_DIR,
  APP_BUILD_MANIFEST,
  APP_BUNDLE_FILES,
  type AppBuildManifest,
  AppBuildManifestSchema,
} from '@dominevo/types/node'
import { z } from 'zod'
import {
  type AppTracks,
  type BuildRef,
  promote,
  releaseBeta,
  sameBytes,
  trackedApp,
} from './app-tracks'
import { addEntry, releaseUnreleased } from './changelog'

/** A published version of a package, unpacked: its root, whose `package.json` says which it is. */
export type FetchPackage = (name: string, version: string) => Promise<string>

const PackageJsonSchema = z.looseObject({ name: z.string(), version: z.string() })

export const readPackageJson = (dir: string): z.infer<typeof PackageJsonSchema> =>
  PackageJsonSchema.parse(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')))

interface BuildBytes {
  readonly native: Buffer
  readonly web: Buffer
}

const digestOf = (bytes: Buffer): BuildRef['native'] => ({
  sha256: createHash('sha256').update(bytes).digest('hex'),
  bytes: bytes.length,
})

function readBytes(packageDir: string, dir: string): BuildBytes | null {
  const native = join(packageDir, dir, APP_BUNDLE_FILES.native)
  const web = join(packageDir, dir, APP_BUNDLE_FILES.web)
  if (!existsSync(native) || !existsSync(web)) return null
  return { native: readFileSync(native), web: readFileSync(web) }
}

function readManifest(packageDir: string, dir: string): AppBuildManifest {
  const file = join(packageDir, dir, APP_BUILD_MANIFEST)
  if (!existsSync(file)) throw new Error(`${dir}/${APP_BUILD_MANIFEST} is missing`)
  return AppBuildManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
}

/** The build in `dir`, described as one that `published` carries in `publishedDir`. */
export function describeBuild(
  packageDir: string,
  dir: string,
  published: string,
  publishedDir: string,
): BuildRef {
  const bytes = readBytes(packageDir, dir)
  if (bytes === null) throw new Error(`${dir} holds no build`)
  const { hostApi, nativeModules, version, signature } = readManifest(packageDir, dir)
  if (hostApi === undefined)
    throw new Error(`${dir}: the entry module must say \`export const hostApi = <number>\``)
  const [native, web] = [digestOf(bytes.native), digestOf(bytes.web)]
  const hash = createHash('sha256').update(bytes.native).update(bytes.web).digest('hex')
  return {
    published,
    dir: publishedDir,
    version: version ?? `${published}+${hash.slice(0, 12)}`,
    hostApi,
    nativeModules: nativeModules ?? [],
    native,
    web,
    ...(signature === undefined ? {} : { signature }),
  }
}

/** The bytes a reference names, from the version that carries them. */
async function fetchBytes(name: string, ref: BuildRef, fetch: FetchPackage): Promise<BuildBytes> {
  const bytes = readBytes(await fetch(name, ref.published), ref.dir)
  const found = bytes === null ? null : [digestOf(bytes.native).sha256, digestOf(bytes.web).sha256]
  if (bytes === null || found?.[0] !== ref.native.sha256 || found[1] !== ref.web.sha256)
    throw new Error(`${name}@${ref.published} does not carry build ${ref.version} in ${ref.dir}`)
  return bytes
}

function writeBuild(packageDir: string, dir: string, ref: BuildRef, bytes: BuildBytes): void {
  const { version, hostApi, nativeModules, signature } = ref
  const manifest: AppBuildManifest = {
    version,
    hostApi,
    nativeModules,
    ...(signature === undefined ? {} : { signature }),
  }
  mkdirSync(join(packageDir, dir), { recursive: true })
  writeFileSync(join(packageDir, dir, APP_BUNDLE_FILES.native), bytes.native)
  writeFileSync(join(packageDir, dir, APP_BUNDLE_FILES.web), bytes.web)
  writeFileSync(join(packageDir, dir, APP_BUILD_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`)
}

const betaDirOf = (dir: string): string => `${dir}/${APP_BETA_DIR}`

const appsOf = (tracks: AppTracks, packageDir: string): readonly string[] =>
  Object.keys(tracks.apps).filter((id) => tracks.apps[id]?.package === packageDir)

/**
 * Turn the fresh build of one package into what it publishes, and return the file with the betas it now
 * carries. `packageDir` is as the file spells it; its `package.json` already has the version to publish.
 */
export async function assemblePackage(
  root: string,
  packageDir: string,
  tracks: AppTracks,
  fetch: FetchPackage,
): Promise<AppTracks> {
  const dir = join(root, packageDir)
  const { name, version } = readPackageJson(dir)
  let next = tracks
  for (const appId of appsOf(tracks, packageDir)) {
    const { dir: appDir, stable } = trackedApp(tracks, appId)
    const built = readBytes(dir, appDir)
    if (built === null) throw new Error(`${appId} is not built in ${packageDir}/${appDir}`)
    if (readManifest(dir, appDir).version !== undefined)
      throw new Error(`${packageDir} was already assembled: build it again first`)
    next = releaseBeta(next, appId, describeBuild(dir, appDir, version, betaDirOf(appDir)))
    const { beta } = trackedApp(next, appId)
    const stableBytes = stable === null ? null : await fetchBytes(name, stable, fetch)
    for (const file of [...Object.values(APP_BUNDLE_FILES), APP_BUILD_MANIFEST])
      rmSync(join(dir, appDir, file))
    rmSync(join(dir, betaDirOf(appDir)), { recursive: true, force: true })
    if (stable !== null && stableBytes !== null) writeBuild(dir, appDir, stable, stableBytes)
    if (beta !== null && !sameBytes(beta, stable)) writeBuild(dir, betaDirOf(appDir), beta, built)
  }
  return next
}

/** Whether the package in `packageDir` carries exactly the stable build and the beta named for an app. */
function carries(packageDir: string, dir: string, ref: BuildRef | null): boolean {
  const bytes = readBytes(packageDir, dir)
  if (bytes === null || ref === null) return bytes === null && ref === null
  return (
    digestOf(bytes.native).sha256 === ref.native.sha256 &&
    digestOf(bytes.web).sha256 === ref.web.sha256
  )
}

const nextPatch = (version: string): string => {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (parts === null) throw new Error(`${version} is not a released version`)
  return `${parts[1]}.${parts[2]}.${Number(parts[3]) + 1}`
}

export interface Promotion {
  readonly tracks: AppTracks
  /** What to publish: the package root and its new version; `null` when npm already serves it. */
  readonly repacked: {
    readonly dir: string
    readonly name: string
    readonly version: string
  } | null
}

/**
 * Promote the beta of one app. The published package is taken as it is and only the app's stable build,
 * the package version and its changelog change. Run again after a publish whose record was lost, it finds
 * the promotion on npm and only returns the file.
 */
export async function repackPromotion(
  root: string,
  tracks: AppTracks,
  appId: string,
  fetch: FetchPackage,
  date: string,
): Promise<Promotion> {
  const promoted = promote(tracks, appId)
  const { package: packageDir, dir: appDir, stable: build } = trackedApp(promoted, appId)
  if (build === null) throw new Error(`${appId} has no beta to promote`)
  const { name } = readPackageJson(join(root, packageDir))
  const dir = await fetch(name, 'latest')
  const latest = readPackageJson(dir)
  const done = carries(dir, appDir, build)
  for (const id of appsOf(tracks, packageDir)) {
    const { dir: at, stable, beta } = trackedApp(id === appId && done ? promoted : tracks, id)
    const betaAsPublished = sameBytes(beta, stable) ? null : beta
    const betaThere = readBytes(dir, betaDirOf(at)) !== null
    if (
      !carries(dir, at, stable) ||
      (betaThere ? !carries(dir, betaDirOf(at), beta) : betaAsPublished !== null)
    )
      throw new Error(
        `${name}@${latest.version} does not carry the builds the file names for ${id}`,
      )
  }
  if (done) return { tracks: promoted, repacked: null }
  const version = nextPatch(latest.version)
  writeBuild(dir, appDir, build, await fetchBytes(name, build, fetch))
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ ...latest, version }, null, 2)}\n`)
  const changelog = join(dir, 'CHANGELOG.md')
  if (existsSync(changelog)) {
    const line = `${appId} ${build.version}, until now the beta, is the stable version`
    const text = addEntry(readFileSync(changelog, 'utf8'), line)
    writeFileSync(changelog, releaseUnreleased(text, version, date).text)
  }
  return { tracks: promoted, repacked: { dir, name, version } }
}

/**
 * Start tracking an app: the build npm serves today is its stable one, so nobody loses it. With
 * `betaOnly` the app has no stable build until its first promotion.
 */
export async function trackApp(
  root: string,
  tracks: AppTracks,
  app: { readonly id: string; readonly package: string; readonly dir: string },
  betaOnly: boolean,
  fetch: FetchPackage,
): Promise<AppTracks> {
  if (tracks.apps[app.id] !== undefined) throw new Error(`${app.id} is already tracked`)
  const { package: packageDir, dir } = app
  const add = (build: BuildRef | null): AppTracks => ({
    apps: { ...tracks.apps, [app.id]: { package: packageDir, dir, stable: build, beta: build } },
  })
  if (betaOnly) return add(null)
  const published = await fetch(readPackageJson(join(root, packageDir)).name, 'latest')
  const { version } = readPackageJson(published)
  return add(describeBuild(published, dir, version, dir))
}
