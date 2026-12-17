/**
 * A package folded into the closure is a LEFTOVER wherever else it is installed.
 *
 * `@dominevo/addon-device-history`, then personal-devices and terminal, moved
 * into `@dominevo/server/system` and kept their addon ids. A node that had the
 * npm package installed still holds `<dataDir>/addons/@dominevo/<pkg>`; every
 * scan, install, update and convergence that reads the addons dir would keep it
 * alive (or deliver it again). One derived rule, no hard-coded list:
 *
 *   an `@dominevo/*` package whose addon ids are ALL declared by the running
 *   closure's builtins is a folded leftover.
 *
 * The closure carrier itself (`@dominevo/server`) is never a leftover — its ids
 * are, by definition, all builtin.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

/** The package that carries the closure's builtins. */
export const CLOSURE_CARRIER_PACKAGE = '@dominevo/server'

/** Typed refusal code, shared by the install/update refusals and their logs. */
export const FOLDED_PACKAGE_CODE = 'package-folded-into-closure'

/** The ids a package.json / registry version document declares in `dominevo.addons[]`. */
export function declaredAddonIds(manifest: unknown): readonly string[] {
  if (typeof manifest !== 'object' || manifest === null) return []
  const dominevo: unknown = Reflect.get(manifest, 'dominevo')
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
}

function readJson(file: string): unknown {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'))
    return raw
  } catch {
    return null
  }
}

/** The addon ids a package directory declares on disk (empty when unreadable). */
export function readPackageAddonIds(packageDir: string): readonly string[] {
  return declaredAddonIds(readJson(path.join(packageDir, 'package.json')))
}

/** The addon ids the closure's builtins declare; empty when the closure is not resolvable. */
export function readClosureBuiltinIds(closureSystemDir: string | null): ReadonlySet<string> {
  if (closureSystemDir === null) return new Set()
  return new Set(readPackageAddonIds(closureSystemDir))
}

/** Is this package a leftover of a fold, given the ids the closure's builtins declare? */
export function isFoldedLeftover(
  packageName: string,
  addonIds: readonly string[],
  closureBuiltinIds: ReadonlySet<string>,
): boolean {
  if (packageName === CLOSURE_CARRIER_PACKAGE) return false
  if (!packageName.startsWith('@dominevo/')) return false
  if (addonIds.length === 0) return false
  return addonIds.every((id) => closureBuiltinIds.has(id))
}

/** The reason line every drop / skip / refusal logs, naming the package. */
export function foldedLeftoverReason(packageName: string): string {
  return `${packageName} is folded into the server closure (${FOLDED_PACKAGE_CODE}): every addon it declares is a closure builtin`
}

/**
 * Package names among `roster` entries (an addon id plus the package reporting
 * it) whose reported ids are all closure builtins.
 */
export function foldedPackagesOfRoster(
  roster: readonly {
    readonly id: string
    readonly packageName?: string | undefined
  }[],
  closureBuiltinIds: ReadonlySet<string>,
): readonly string[] {
  const byPackage = new Map<string, string[]>()
  for (const entry of roster) {
    if (entry.packageName === undefined) continue
    const ids = byPackage.get(entry.packageName) ?? []
    ids.push(entry.id)
    byPackage.set(entry.packageName, ids)
  }
  return [...byPackage.entries()]
    .filter(([name, ids]) => isFoldedLeftover(name, ids, closureBuiltinIds))
    .map(([name]) => name)
}

/**
 * Every `@dominevo/*` package directory under the addon root, with its package
 * name. A `<pkg>.removing-<ts>` aside left by an interrupted sweep is not a
 * package and is never listed.
 */
export function listScopedPackageDirs(
  addonRoot: string,
): readonly { readonly name: string; readonly dir: string }[] {
  const scope = path.join(addonRoot, '@dominevo')
  try {
    return fs
      .readdirSync(scope)
      .filter((sub) => !sub.includes('.removing-'))
      .filter((sub) => fs.existsSync(path.join(scope, sub, 'package.json')))
      .map((sub) => ({ name: `@dominevo/${sub}`, dir: path.join(scope, sub) }))
  } catch {
    return []
  }
}
