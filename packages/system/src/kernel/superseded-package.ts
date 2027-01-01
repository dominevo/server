/**
 * A package whose addons moved into another package of the same scope (D1342).
 *
 * A bundle takes over an addon id that a package of its own used to ship. A node
 * that installed both then holds two packages declaring one id, and which of
 * them a directory scan meets first is the file system's choice. One derived
 * rule, no list:
 *
 *   a scoped package is SUPERSEDED when another installed package of the same
 *   scope declares every addon id it declares, and more.
 *
 * "And more" is what gives the rule a direction: the bundle declares the moved
 * id next to its own, so it can never be superseded by the package it replaced.
 * Two packages declaring exactly the same ids are left to the loader's
 * first-owner rule, which refuses the second by name.
 *
 * The addon id is unchanged by the move, and everything stored is keyed by it
 * (settings, per-device and per-node choices, capability bindings, the addon's
 * data folder), so nothing is migrated: only the package that serves the id
 * changes.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

/** Typed reason code, shared by every skip, refusal and removal of a superseded package. */
export const SUPERSEDED_PACKAGE_CODE = 'package-superseded'

/** What the rule reads of one installed package. */
export interface InstalledPackageIds {
  readonly name: string
  readonly addonIds: readonly string[]
}

/** One installed package directory, with what it declares. */
export interface InstalledPackageDir extends InstalledPackageIds {
  readonly dir: string
}

function scopeOf(packageName: string): string | null {
  if (!packageName.startsWith('@')) return null
  const slash = packageName.indexOf('/')
  return slash > 1 ? packageName.slice(0, slash) : null
}

function supersedes(by: InstalledPackageIds, candidate: InstalledPackageIds): boolean {
  if (by.name === candidate.name) return false
  const scope = scopeOf(candidate.name)
  if (scope === null || scopeOf(by.name) !== scope) return false
  if (candidate.addonIds.length === 0) return false
  const declared = new Set(by.addonIds)
  if (declared.size <= new Set(candidate.addonIds).size) return false
  return candidate.addonIds.every((id) => declared.has(id))
}

/**
 * The package that supersedes `candidate` among `installed`, or `null`. With
 * several, the first by name: the answer never depends on the order of a scan.
 */
export function supersededBy(
  candidate: InstalledPackageIds,
  installed: readonly InstalledPackageIds[],
): string | null {
  const owners = installed
    .filter((other) => supersedes(other, candidate))
    .map((other) => other.name)
    .toSorted()
  return owners[0] ?? null
}

/** Every superseded package among `installed`: its name to the package that took its ids over. */
export function supersededPackages(
  installed: readonly InstalledPackageIds[],
): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const candidate of installed) {
    const by = supersededBy(candidate, installed)
    if (by !== null) out.set(candidate.name, by)
  }
  return out
}

/** The line every skip, refusal and removal logs, naming both packages. */
export function supersededReason(packageName: string, by: string): string {
  return `${packageName} is superseded by ${by} (${SUPERSEDED_PACKAGE_CODE}): every addon it declares is declared there`
}

function manifestOf(dir: string): InstalledPackageDir | null {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'))
    if (typeof raw !== 'object' || raw === null) return null
    const name: unknown = Reflect.get(raw, 'name')
    if (typeof name !== 'string' || name.length === 0) return null
    const dominevo: unknown = Reflect.get(raw, 'dominevo')
    const addons: unknown =
      typeof dominevo === 'object' && dominevo !== null ? Reflect.get(dominevo, 'addons') : null
    const addonIds: string[] = []
    for (const entry of Array.isArray(addons) ? addons : []) {
      const id: unknown =
        typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'id') : null
      if (typeof id === 'string') addonIds.push(id)
    }
    return { name, dir, addonIds }
  } catch {
    return null
  }
}

function subdirs(dir: string): readonly string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('.') && !entry.name.includes('.removing-'))
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

/**
 * Every scoped package directory under an addon root that has a readable
 * manifest, with the ids it declares. A directory set aside by a removal
 * (`<pkg>.removing-<ts>`) or parked under a dot name is not a package.
 */
export function readInstalledPackages(addonRoot: string): readonly InstalledPackageDir[] {
  const found: InstalledPackageDir[] = []
  for (const scope of subdirs(addonRoot)) {
    if (!scope.startsWith('@')) continue
    for (const sub of subdirs(path.join(addonRoot, scope))) {
      const manifest = manifestOf(path.join(addonRoot, scope, sub))
      if (manifest !== null) found.push(manifest)
    }
  }
  return found
}

/** One superseded package found on disk. */
export interface SupersededPackageDir {
  readonly name: string
  readonly dir: string
  readonly by: string
  readonly addonIds: readonly string[]
}

/** The superseded packages under an addon root, by directory. */
export function readSupersededPackages(addonRoot: string): readonly SupersededPackageDir[] {
  const installed = readInstalledPackages(addonRoot)
  const out: SupersededPackageDir[] = []
  for (const pkg of installed) {
    const by = supersededBy(pkg, installed)
    if (by !== null) out.push({ name: pkg.name, dir: pkg.dir, by, addonIds: pkg.addonIds })
  }
  return out
}
