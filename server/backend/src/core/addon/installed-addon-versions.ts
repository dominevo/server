/**
 * `package name -> version` of every addon package installed under an addons
 * dir (D989) — the input to "which addons does the staged server want updated
 * with it". Read from the package.json on disk, in any npm scope
 * (`@<scope>/<name>`) or flat (`<name>`); a package whose version cannot be
 * read is `null`, never absent and never `'0.0.0'`.
 *
 * A first-party `@dominevo/*` package is listed by name; any other package is
 * an addon only when it declares a non-empty `dominevo.addons[]` (planning#868).
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { isFirstPartyPackage } from '@dominevo/server/system'
import { declaresAddons } from './addon-package-admission.js'

interface PackageView {
  readonly name: string
  readonly version: string | null
  readonly addonsDeclared: boolean
}

function readPackage(packageJsonPath: string): PackageView | null {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'))
    if (typeof raw !== 'object' || raw === null) return null
    const name: unknown = Reflect.get(raw, 'name')
    const version: unknown = Reflect.get(raw, 'version')
    if (typeof name !== 'string') return null
    return {
      name,
      version: typeof version === 'string' && version.length > 0 ? version : null,
      addonsDeclared: declaresAddons(raw),
    }
  } catch {
    return null
  }
}

function listDirs(dir: string): readonly fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

export function readInstalledAddonVersions(
  addonsDir: string,
): Readonly<Record<string, string | null>> {
  const found: Record<string, string | null> = {}
  const scan = (dir: string): void => {
    for (const entry of listDirs(dir)) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const pkg = readPackage(path.join(dir, entry.name, 'package.json'))
      if (pkg === null) continue
      if (isFirstPartyPackage(pkg.name) || pkg.addonsDeclared) found[pkg.name] = pkg.version
    }
  }
  scan(addonsDir)
  for (const entry of listDirs(addonsDir)) {
    if (entry.isDirectory() && entry.name.startsWith('@')) scan(path.join(addonsDir, entry.name))
  }
  return found
}
