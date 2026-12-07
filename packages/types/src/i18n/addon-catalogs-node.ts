/**
 * The catalogs of INSTALLED addons on Node (D863), for a process that cannot
 * reach the hub's catalog registry singleton: the notification centre runs
 * forked and renders an addon's own words in the recipient's language.
 *
 * An addon package may ship `i18n/<lang>.json`; its namespace is the package's
 * short name ({@link catalogNamespaceOf}). The hub registry and this reader
 * share {@link readAddonCatalogFile}, so a file is validated once, the same way.
 * Addon catalogs carry no source hashes, so (like the hub) nothing is hash
 * filtered: the English that travels beside every key is the floor.
 *
 * Invalidation: there is no per-process hook for `addon.installed` here, so the
 * scan is cached for {@link ADDON_CATALOG_TTL_MS} per addons dir and language.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  CatalogFileSchema,
  DEFAULT_CATALOG_LANG,
  type CatalogFile,
  type CatalogLang,
  type CatalogLookup,
} from './translation.js'
import { FRAMEWORK_CATALOG_NAMESPACES } from './phrase.js'
import { frameworkCatalogLookup } from './framework-catalogs-node.js'

/** `@dominevo/addon-provider-reolink` -> `provider-reolink`; `@dominevo/server/system` -> `system`. */
export function catalogNamespaceOf(packageName: string): string {
  return packageName.replace(/^@dominevo\//, '').replace(/^addon-/, '')
}

/** How long an addons-dir scan is served before the directory is read again. */
export const ADDON_CATALOG_TTL_MS = 60_000

export type AddonCatalogRead =
  | { readonly ok: true; readonly texts: CatalogFile }
  | { readonly ok: false; readonly reason: string; readonly missing: boolean }

/** One `i18n/<lang>.json`: validated flat string map, or why not (`missing` = no such file, normal). */
export function readAddonCatalogFile(file: string): AddonCatalogRead {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return { ok: false, reason: 'missing', missing: true }
  }
  try {
    const parsed = CatalogFileSchema.safeParse(JSON.parse(text))
    return parsed.success
      ? { ok: true, texts: parsed.data }
      : { ok: false, reason: parsed.error.issues[0]?.message ?? 'invalid', missing: false }
  } catch (err: unknown) {
    return { ok: false, reason: err instanceof Error ? err.message : 'bad JSON', missing: false }
  }
}

/** The addons directory a node loads from, as the hub resolves it. */
export function installedAddonsDir(): string {
  return (
    process.env['DOMINEVO_ADDONS_DIR'] ??
    path.resolve(path.resolve(process.env['DOMINEVO_DATA'] ?? 'dominevo-data'), 'addons')
  )
}

interface PackageDir {
  readonly name: string
  readonly dir: string
}

function subdirs(dir: string): readonly fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())
  } catch {
    return []
  }
}

function packageDirs(addonsDir: string): readonly PackageDir[] {
  const out: PackageDir[] = []
  for (const entry of subdirs(addonsDir)) {
    if (entry.name.startsWith('.')) continue
    if (!entry.name.startsWith('@')) {
      out.push({ name: entry.name, dir: path.join(addonsDir, entry.name) })
      continue
    }
    for (const child of subdirs(path.join(addonsDir, entry.name))) {
      out.push({
        name: `${entry.name}/${child.name}`,
        dir: path.join(addonsDir, entry.name, child.name),
      })
    }
  }
  return out
}

function loadAddonNamespaces(
  addonsDir: string,
  lang: CatalogLang,
): ReadonlyMap<string, CatalogFile> {
  const byNamespace = new Map<string, CatalogFile>()
  for (const pkg of packageDirs(addonsDir)) {
    const read = readAddonCatalogFile(path.join(pkg.dir, 'i18n', `${lang}.json`))
    if (read.ok) byNamespace.set(catalogNamespaceOf(pkg.name), read.texts)
  }
  return byNamespace
}

interface CachedScan {
  readonly at: number
  readonly byNamespace: ReadonlyMap<string, CatalogFile>
}

const scans = new Map<string, CachedScan>()

/** Spec hook: forget every cached scan. */
export function resetInstalledAddonCatalogsForTests(): void {
  scans.clear()
}

/**
 * A lookup over the framework namespaces AND the namespaces of the addons installed
 * under `addonsDir`, for one language. English answers nothing: the phrase's own
 * English is the text. A missing key, file or addon reads as English.
 */
export function installedCatalogLookup(
  lang: CatalogLang,
  addonsDir: string = installedAddonsDir(),
  now: () => number = Date.now,
): CatalogLookup {
  if (lang === DEFAULT_CATALOG_LANG) return () => undefined
  const framework = frameworkCatalogLookup(lang)
  return (ns, key) => {
    if (FRAMEWORK_CATALOG_NAMESPACES.some((n) => n === ns)) return framework(ns, key)
    const cacheKey = `${addonsDir}\u0000${lang}`
    let scan = scans.get(cacheKey)
    if (scan === undefined || now() - scan.at > ADDON_CATALOG_TTL_MS) {
      scan = { at: now(), byNamespace: loadAddonNamespaces(addonsDir, lang) }
      scans.set(cacheKey, scan)
    }
    return scan.byNamespace.get(ns)?.[key]
  }
}
