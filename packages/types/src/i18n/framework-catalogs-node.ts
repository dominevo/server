/**
 * The framework catalogs (`caps`, `vocab`) on Node (D1112).
 *
 * They are files of this package (`i18n/<ns>/<lang>.json`, with the hash of the
 * English each translation was made from in `i18n/<ns>/sources/<lang>.json`).
 * The hub registers them in its catalog registry; a forked addon and the
 * notification centre cannot reach that singleton, so they ask
 * {@link frameworkCatalogLookup} for the language they deliver in. Both go
 * through {@link freshTranslations}: a stale translation is never served.
 * Node only (`node:fs`), so it stays off the root entry.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { freshTranslations, type DroppedTranslation } from './catalog-freshness.js'
import {
  CatalogFileSchema,
  DEFAULT_CATALOG_LANG,
  type CatalogFile,
  type CatalogLang,
  type CatalogLookup,
} from './translation.js'
import { FRAMEWORK_CATALOG_NAMESPACES, type FrameworkCatalogNamespace } from './phrase.js'

const PackageNameSchema = z.object({ name: z.string() })
const TYPES_PACKAGE = '@dominevo/types'

function isTypesPackageDir(dir: string): boolean {
  try {
    const manifest = PackageNameSchema.safeParse(
      JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')),
    )
    return manifest.success && manifest.data.name === TYPES_PACKAGE
  } catch {
    return false
  }
}

/**
 * `<this package>/i18n`, found by walking up from this module (the same from
 * `src/`, `dist/` and `dist/esm/`), or `null` when the package is not on disk.
 */
export function frameworkCatalogDir(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (;;) {
    if (isTypesPackageDir(dir)) return path.join(dir, 'i18n')
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function readCatalogFile(file: string): CatalogFile {
  try {
    const parsed = CatalogFileSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

export interface LoadedFrameworkCatalog {
  /** The translations that may be served; empty for English, whose text is on the phrase. */
  readonly texts: CatalogFile
  readonly dropped: readonly DroppedTranslation[]
}

/** One namespace in one language, hash-filtered. A missing file reads as empty. */
export function loadFrameworkCatalog(
  ns: FrameworkCatalogNamespace,
  lang: CatalogLang,
  dir: string | null = frameworkCatalogDir(),
): LoadedFrameworkCatalog {
  if (dir === null || lang === DEFAULT_CATALOG_LANG) return { texts: {}, dropped: [] }
  const en = readCatalogFile(path.join(dir, ns, `${DEFAULT_CATALOG_LANG}.json`))
  const translated = readCatalogFile(path.join(dir, ns, `${lang}.json`))
  const sources = readCatalogFile(path.join(dir, ns, 'sources', `${lang}.json`))
  const { kept, dropped } = freshTranslations(en, translated, sources)
  return { texts: kept, dropped }
}

const lookups = new Map<string, CatalogLookup>()

/**
 * A lookup over `caps` and `vocab` for one language, cached per directory and
 * language. English answers nothing: the phrase's own English is the text.
 */
export function frameworkCatalogLookup(
  lang: CatalogLang,
  dir: string | null = frameworkCatalogDir(),
): CatalogLookup {
  const cacheKey = `${dir ?? ''}\u0000${lang}`
  const cached = lookups.get(cacheKey)
  if (cached !== undefined) return cached
  const byNamespace = new Map<string, CatalogFile>()
  for (const ns of FRAMEWORK_CATALOG_NAMESPACES) {
    byNamespace.set(ns, loadFrameworkCatalog(ns, lang, dir).texts)
  }
  const lookup: CatalogLookup = (ns, key) => byNamespace.get(ns)?.[key]
  lookups.set(cacheKey, lookup)
  return lookup
}
