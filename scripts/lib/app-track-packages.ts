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
  restore,
  sameBytes,
  trackedApp,
} from './app-tracks'
import { addEntry, copyRelease, releaseUnreleased } from './changelog'

/**
 * A published version of a package, unpacked: its root, whose `package.json` says which it is. `null`
 * only when npm answered that there is no such package or version.
 */
export type FetchPackage = (name: string, version: string) => Promise<string | null>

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
  const dir = await fetch(name, ref.published)
  const bytes = dir === null ? null : readBytes(dir, ref.dir)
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
 * Refuse to go on when what people run today is not what the file calls stable: then a promotion went out
 * and its record did not, and putting back the stable build of the file would take it from everybody.
 */
async function refuseOtherStable(
  name: string,
  packageDir: string,
  tracks: AppTracks,
  fetch: FetchPackage,
): Promise<void> {
  const latest = await fetch(name, 'latest')
  for (const appId of appsOf(tracks, packageDir)) {
    const { dir, stable } = trackedApp(tracks, appId)
    if (latest === null ? stable === null : carries(latest, dir, stable)) continue
    const at = latest === null ? '' : `@${readPackageJson(latest).version}`
    throw new Error(
      `${name}${at} does not carry the stable build app-tracks.json names for ${appId}. ` +
        'If a promotion was published and its record is missing, run it again: it only writes the file',
    )
  }
}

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
  if (appsOf(tracks, packageDir).length === 0) return tracks
  await refuseOtherStable(name, packageDir, tracks, fetch)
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
  /** The changelog of the addon in the repository, with the published version in it. */
  readonly changelog: string | null
  /** What to publish: the package root and its new version; `null` when npm already serves it. */
  readonly repacked: {
    readonly dir: string
    readonly name: string
    readonly version: string
  } | null
}

/** A new stable build of one app: the file before and after, and the changelog line that says so. */
interface StableChange {
  readonly appId: string
  readonly tracks: AppTracks
  readonly changed: AppTracks
  readonly line: (version: string) => string
}

/**
 * Publish a new stable build of one app. The published package is taken as it is and only the app's stable
 * build, the package version and its changelog change; a beta that was the same build as the stable one
 * gets its own copy, so whoever takes betas keeps it. Run again after a publish whose record was lost, it
 * finds the change on npm and only returns the file.
 */
async function repackStable(
  root: string,
  { appId, tracks, changed, line }: StableChange,
  fetch: FetchPackage,
  date: string,
): Promise<Promotion> {
  const {
    package: packageDir,
    dir: appDir,
    stable: build,
    beta: newest,
  } = trackedApp(changed, appId)
  if (build === null) throw new Error(`${appId} would have no stable build`)
  const { name } = readPackageJson(join(root, packageDir))
  const dir = await fetch(name, 'latest')
  if (dir === null) throw new Error(`${name} is not on npm`)
  const latest = readPackageJson(dir)
  const done = carries(dir, appDir, build)
  for (const id of appsOf(tracks, packageDir)) {
    const { dir: at, stable, beta } = trackedApp(id === appId && done ? changed : tracks, id)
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
  const ours = join(root, packageDir, 'CHANGELOG.md')
  const theirs = join(dir, 'CHANGELOG.md')
  const changelogWith = (version: string): string | null =>
    existsSync(ours) && existsSync(theirs)
      ? copyRelease(readFileSync(theirs, 'utf8'), readFileSync(ours, 'utf8'), version)
      : null
  if (done) return { tracks: changed, changelog: changelogWith(latest.version), repacked: null }
  const version = nextPatch(latest.version)
  const bytes = await fetchBytes(name, build, fetch)
  if (newest !== null && !sameBytes(newest, build) && readBytes(dir, betaDirOf(appDir)) === null)
    writeBuild(dir, betaDirOf(appDir), newest, await fetchBytes(name, newest, fetch))
  writeBuild(dir, appDir, build, bytes)
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ ...latest, version }, null, 2)}\n`)
  if (existsSync(theirs)) {
    const text = addEntry(readFileSync(theirs, 'utf8'), line(build.version))
    writeFileSync(theirs, releaseUnreleased(text, version, date).text)
  }
  return {
    tracks: changed,
    changelog: changelogWith(version),
    repacked: { dir, name, version },
  }
}

/** The beta of one app becomes its stable build, for everybody. */
export async function repackPromotion(
  root: string,
  tracks: AppTracks,
  appId: string,
  fetch: FetchPackage,
  date: string,
): Promise<Promotion> {
  const line = (version: string): string =>
    `${appId} ${version}, until now the beta, is the stable version`
  return repackStable(root, { appId, tracks, changed: promote(tracks, appId), line }, fetch, date)
}

/** One app goes back to `version`, a build that was its stable one before (`history`). */
export async function repackRestore(
  root: string,
  tracks: AppTracks,
  appId: string,
  version: string,
  history: readonly AppTracks[],
  fetch: FetchPackage,
  date: string,
): Promise<Promotion> {
  const line = (name: string): string => `${appId} ${name} is the stable version again`
  const changed = restore(tracks, appId, version, history)
  return repackStable(root, { appId, tracks, changed, line }, fetch, date)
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
  const { name } = readPackageJson(join(root, packageDir))
  const published = await fetch(name, 'latest')
  if (published === null) throw new Error(`${name} is not on npm: track the app with --beta-only`)
  const { version } = readPackageJson(published)
  return add(describeBuild(published, dir, version, dir))
}
