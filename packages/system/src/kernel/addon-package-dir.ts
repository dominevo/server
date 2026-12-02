import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * The one definition of "what an addon package is called and where it lives".
 * The installer, the hub's admission policy and the page/widget bundle
 * resolvers all import from here — no second copy of the name rule or of the
 * `addons/<scope>/<name>` path rule.
 */

/** The first-party scope: the only one whose packages may also be framework-tier. */
export const FIRST_PARTY_SCOPE_PREFIX = '@dominevo/'

/** A SCOPED npm name (`@scope/name`): the only shape that may become a directory under `addonsDir`. */
const SCOPED_PACKAGE_NAME_RE = /^@[a-z0-9][a-z0-9._~-]*\/[a-z0-9][a-z0-9._~-]*$/

/** An npm name at all, scoped or not (what an unscoped refusal is told apart from). */
const ANY_PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/

const MAX_PACKAGE_NAME_LENGTH = 214

export type PackageNameVerdict = 'ok' | 'unscoped' | 'invalid'

/**
 * Judge a package name for installation. An addon outside `@dominevo` MUST be
 * scoped: an unscoped `addon-foo` would land in the legacy flat directory of
 * `@dominevo/addon-foo`.
 */
export function judgePackageName(name: string): PackageNameVerdict {
  if (name.length > MAX_PACKAGE_NAME_LENGTH) return 'invalid'
  if (SCOPED_PACKAGE_NAME_RE.test(name)) return 'ok'
  return ANY_PACKAGE_NAME_RE.test(name) ? 'unscoped' : 'invalid'
}

export function isFirstPartyPackage(name: string): boolean {
  return name.startsWith(FIRST_PARTY_SCOPE_PREFIX)
}

/** The directory name (without scope) of a package: `@scope/addon-x` -> `addon-x`. */
export function unscopedName(packageName: string): string {
  const slash = packageName.indexOf('/')
  return packageName.startsWith('@') && slash > 0 ? packageName.slice(slash + 1) : packageName
}

interface PackageDirCacheEntry {
  readonly dir: string
}

/** addonsDir + addonId -> package dir, validated by existsSync on every hit. */
const packageDirCache = new Map<string, PackageDirCacheEntry>()

/** The addon ids an installed package directory declares in `dominevo.addons[]`. */
export function readDeclaredAddonIds(packageDir: string): readonly string[] {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
    if (typeof raw !== 'object' || raw === null) return []
    const dominevo: unknown = Reflect.get(raw, 'dominevo')
    if (typeof dominevo !== 'object' || dominevo === null) return []
    const addons: unknown = Reflect.get(dominevo, 'addons')
    if (!Array.isArray(addons)) return []
    const ids: string[] = []
    for (const entry of addons) {
      if (typeof entry !== 'object' || entry === null) continue
      const id: unknown = Reflect.get(entry, 'id')
      if (typeof id === 'string') ids.push(id)
    }
    return ids
  } catch {
    return []
  }
}

function listDirs(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() || d.isSymbolicLink())
      .map((d) => d.name)
  } catch {
    return []
  }
}

/** What the resolver reports when two installed packages declare the same addon id. */
export interface DuplicateAddonDeclaration {
  readonly addonId: string
  readonly chosen: string
  readonly ignored: readonly string[]
}

export type DuplicateAddonReporter = (duplicate: DuplicateAddonDeclaration) => void

const FIRST_PARTY_SCOPE = '@dominevo'

const reportedDuplicates = new Set<string>()

/** Every package dir under one scope that declares `addonId`, sorted by name. */
function declaringPackagesIn(addonsDir: string, scope: string, addonId: string): string[] {
  return listDirs(path.join(addonsDir, scope))
    .sort()
    .map((name) => path.join(addonsDir, scope, name))
    .filter((dir) => readDeclaredAddonIds(dir).includes(addonId))
}

/**
 * The package directory that declares `addonId`, in ANY scope under
 * `addonsDir`, chosen deterministically: the exact first-party layout
 * (`@dominevo/addon-<id>`), then every other `@dominevo` package that declares
 * the id, then the other scopes sorted by name (packages sorted by name inside
 * each). First-party candidates are always checked BEFORE the cache, so a
 * first-party install displaces a cached third-party one. When more than one
 * package declares the id the rest are reported through `onDuplicate`. `null`
 * when no installed package declares it.
 */
export function resolveAddonPackageDir(
  addonsDir: string,
  addonId: string,
  onDuplicate?: DuplicateAddonReporter,
): string | null {
  const exact = path.join(addonsDir, FIRST_PARTY_SCOPE, `addon-${addonId}`)
  if (fs.existsSync(path.join(exact, 'package.json'))) return exact
  const firstParty = declaringPackagesIn(addonsDir, FIRST_PARTY_SCOPE, addonId)
  const cacheKey = `${addonsDir}\0${addonId}`
  const first = firstParty[0]
  if (first !== undefined) {
    packageDirCache.set(cacheKey, { dir: first })
    reportDuplicates(addonId, firstParty, addonsDir, onDuplicate)
    return first
  }
  const cached = packageDirCache.get(cacheKey)
  if (cached && fs.existsSync(path.join(cached.dir, 'package.json'))) return cached.dir

  const others: string[] = []
  for (const scope of listDirs(addonsDir).sort()) {
    if (!scope.startsWith('@') || scope === FIRST_PARTY_SCOPE) continue
    others.push(...declaringPackagesIn(addonsDir, scope, addonId))
  }
  const found = others[0]
  if (found === undefined) {
    packageDirCache.delete(cacheKey)
    return null
  }
  packageDirCache.set(cacheKey, { dir: found })
  reportDuplicates(addonId, others, addonsDir, onDuplicate)
  return found
}

function reportDuplicates(
  addonId: string,
  candidates: readonly string[],
  addonsDir: string,
  onDuplicate: DuplicateAddonReporter | undefined,
): void {
  const [chosen, ...ignored] = candidates
  if (onDuplicate === undefined || chosen === undefined || ignored.length === 0) return
  const rel = (dir: string): string => path.relative(addonsDir, dir)
  const duplicate: DuplicateAddonDeclaration = {
    addonId,
    chosen: rel(chosen),
    ignored: ignored.map(rel),
  }
  // Resolution runs per request: say it once per distinct collision.
  const key = `${addonsDir}\0${addonId}\0${duplicate.chosen}\0${duplicate.ignored.join(',')}`
  if (reportedDuplicates.has(key)) return
  reportedDuplicates.add(key)
  onDuplicate(duplicate)
}

/** The `dist/` directory an addon's page/widget bundles are served from, or `null`. */
export function resolveAddonDistDir(
  addonsDir: string,
  addonId: string,
  onDuplicate?: DuplicateAddonReporter,
): string | null {
  const dir = resolveAddonPackageDir(addonsDir, addonId, onDuplicate)
  return dir === null ? null : path.join(dir, 'dist')
}
