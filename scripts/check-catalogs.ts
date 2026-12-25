#!/usr/bin/env tsx
/**
 * The hub-side translation catalogs are whole (D863, D1111).
 *
 * A catalog is `i18n/<lang>.json` in a package (`packages/system/src/i18n/` for
 * the core `server` namespace): a flat map of key to text. This was a spec in
 * a directory under `scripts/i18n/` the script test lane never collected,
 * so a bulk migration that forgot the Italian half failed nowhere.
 *
 * Refused outright:
 *
 *  - a file that is not a flat map of key to text, or a package without the
 *    English base, or without a shipped language;
 *  - a key present in one language and not in the other, in either direction;
 *  - a translation whose `{placeholders}` differ from the English ones;
 *  - an empty text;
 *  - a `labelKey` / `descriptionKey` / `titleKey` / `contentKey` / `messageKey` in source that
 *    points at a `namespace:key` no catalog has;
 *  - an English literal beside such a key that is not the catalog's English
 *    text: two different literals on one key is how a key derived from too
 *    little context shows, and translates, a text the site never wrote;
 *  - a `userError` / `trpcUserError` code the `server` catalog does not have;
 *  - two packages deriving the same namespace, or a package taking a
 *    namespace reserved for the framework;
 *  - a catalog directory the package's `files` does not publish;
 *  - in `caps` and `vocab` (owner `packages/types`, one directory each, D1112): a
 *    translation with no entry in `sources/<lang>.json`, an entry whose hash is not
 *    the hash of the English now (stale), and an entry with neither a translation
 *    nor an English text (orphan). Key parity is strict for Italian like any other.
 *    These keys are named by the generated vocabulary, so they are not "unused".
 *
 * Pinned, shrink-only (`scripts/i18n/baselines/check-catalogs.json`, per
 * namespace): a key no source file names. A key assembled at runtime looks
 * unused to a text scan, so this is a count that may not grow rather than a
 * refusal.
 *
 * Not judged yet: plural maps and reserved key prefixes — neither exists in
 * the catalogs until the runtime contract lands.
 *
 *   npx tsx scripts/check-catalogs.ts            # judge the tree
 *   npx tsx scripts/check-catalogs.ts --update   # lower the pin after removing keys
 */
import * as fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { SUPPORTED_LOCALES } from '../packages/types/src/i18n/locales.ts'
import {
  checkCatalogs,
  findUnusedKeys,
  type CatalogCheckInput,
  type CatalogPackage,
} from './i18n/lib/catalog-check.ts'
import { countByBucket, runRatchetGuard } from './i18n/lib/ratchet.ts'
import { walkSources } from './lib/walk-sources.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SERVER_NAMESPACE = 'server'
const SERVER_PACKAGE = 'packages/system'
/** Holds the two framework namespaces, one subdirectory each (D1112). */
const FRAMEWORK_PACKAGE = 'packages/types'
const FRAMEWORK_NAMESPACES: readonly string[] = ['caps', 'vocab']

/** Namespaces only the framework may hold (D1111), with the package that holds one today. */
const RESERVED: ReadonlyMap<string, string | null> = new Map([
  [SERVER_NAMESPACE, SERVER_PACKAGE],
  ['caps', FRAMEWORK_PACKAGE],
  ['vocab', FRAMEWORK_PACKAGE],
  ['ui', null],
  ['notifications', null],
  ['viewer', null],
])

const ManifestSchema = z.object({
  name: z.string(),
  files: z.array(z.string()).optional(),
  dominevo: z.object({ addons: z.array(z.object({ id: z.string() })).optional() }).optional(),
})

function addonIdsOf(pkgDir: string): readonly string[] {
  const manifest = ManifestSchema.parse(
    JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')),
  )
  return (manifest.dominevo?.addons ?? []).map((a) => a.id)
}

/** The registry's own derivation (`catalogNamespaceOf`), restated for a package directory. */
function namespaceOf(packageName: string): string {
  return packageName.replace(/^@dominevo\//, '').replace(/^addon-/, '')
}

function readLanguageFiles(dir: string): ReadonlyMap<string, unknown> {
  const files = new Map<string, unknown>()
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    const lang = name.slice(0, -'.json'.length)
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      files.set(lang, raw)
    } catch {
      files.set(lang, null)
    }
  }
  return files
}

/** `<dir>/sources/<lang>.json`: the hash of the English a translation was made from. */
function readSourceFiles(dir: string): ReadonlyMap<string, unknown> {
  const sourcesDir = path.join(dir, 'sources')
  return fs.existsSync(sourcesDir) ? readLanguageFiles(sourcesDir) : new Map<string, unknown>()
}

function isPublished(files: readonly string[] | undefined, catalogDir: string): boolean {
  if (files === undefined) return true
  return files.some((entry) => {
    const clean = entry.replace(/^\.\//, '').replace(/\/(\*\*)?$/, '')
    return catalogDir === clean || catalogDir.startsWith(`${clean}/`)
  })
}

export function loadCatalogPackages(root: string): readonly CatalogPackage[] {
  const out: CatalogPackage[] = []
  const serverDir = path.join(root, SERVER_PACKAGE, 'src/i18n')
  if (fs.existsSync(path.join(serverDir, 'en.json'))) {
    out.push({
      pkg: SERVER_PACKAGE,
      namespace: SERVER_NAMESPACE,
      dir: `${SERVER_PACKAGE}/src/i18n`,
      // Bundled into the framework build, not shipped as loose files.
      published: true,
      files: readLanguageFiles(serverDir),
      addonIds: addonIdsOf(path.join(root, SERVER_PACKAGE)),
    })
  }
  for (const name of fs.readdirSync(path.join(root, 'packages')).toSorted()) {
    const pkgDir = path.join(root, 'packages', name)
    const dir = path.join(pkgDir, 'i18n')
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue
    const manifest = ManifestSchema.parse(
      JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')),
    )
    if (`packages/${name}` === FRAMEWORK_PACKAGE) {
      for (const namespace of FRAMEWORK_NAMESPACES) {
        const nsDir = path.join(dir, namespace)
        if (!fs.existsSync(nsDir)) continue
        out.push({
          pkg: FRAMEWORK_PACKAGE,
          namespace,
          dir: `${FRAMEWORK_PACKAGE}/i18n/${namespace}`,
          published: isPublished(manifest.files, 'i18n'),
          files: readLanguageFiles(nsDir),
          sources: readSourceFiles(nsDir),
        })
      }
      continue
    }
    out.push({
      pkg: `packages/${name}`,
      namespace: namespaceOf(manifest.name),
      dir: `packages/${name}/i18n`,
      published: isPublished(manifest.files, 'i18n'),
      files: readLanguageFiles(dir),
      addonIds: (manifest.dominevo?.addons ?? []).map((a) => a.id),
    })
  }
  return out
}

export function loadCatalogCheckInput(root: string): CatalogCheckInput {
  return {
    packages: loadCatalogPackages(root),
    sources: walkSources(root, ['packages', 'server/backend/src']).filter(
      (f) => f.rel.startsWith('server/') || /^packages\/[^/]+\/src\//.test(f.rel),
    ),
    locales: SUPPORTED_LOCALES,
    errorNamespace: SERVER_NAMESPACE,
    reservedNamespaces: RESERVED,
  }
}

function main(): void {
  const input = loadCatalogCheckInput(ROOT)
  const problems = checkCatalogs(input)
  if (problems.length > 0) {
    console.error(`check-catalogs: ${problems.length} problem(s) in the translation catalogs:`)
    for (const p of problems) console.error(`  ${p.kind}  ${p.where}  ${p.detail}`)
    process.exit(1)
  }
  const unused = findUnusedKeys(input)
  const code = runRatchetGuard(
    {
      name: 'check-catalogs',
      rule: 'a catalog key no source file names — remove it from every language, or reference it:',
      counts: countByBucket(unused.map((u) => u.namespace)),
      detail: (bucket) => unused.filter((u) => u.namespace === bucket).map((u) => u.key),
    },
    process.argv.slice(2),
  )
  if (code === 0) {
    console.log(
      `check-catalogs: ${input.packages.length} namespaces × ${input.locales.length} languages whole`,
    )
  }
  process.exit(code)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
