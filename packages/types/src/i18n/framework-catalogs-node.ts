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
 * The directory a self-contained addon build copies the catalogs into, beside
 * its entries (`tools/build/vite-lib.preset.ts` looks for this literal in the
 * bundle). A bundled addon has no `@dominevo/types` ancestor on the node, so
 * the walk finds this copy instead; it is made from the same package version
 * the bundled code was built with, so text and catalog always agree.
 */
export const BUNDLED_CATALOG_DIR_NAME = 'framework-catalogs'

/**
 * `<this package>/i18n`, or the `framework-catalogs/` copy a bundled addon
 * carries in its dist, found by walking up from this module (the same from
 * `src/`, `dist/` and `dist/esm/`); `null` when neither is on disk.
 */
export function frameworkCatalogDir(): string | null {
  if (resolvedDir === undefined) resolvedDir = findFrameworkCatalogDir(moduleDir())
  return resolvedDir
}

/** The typed reason the catalogs are unreachable; the process that owns a logger reports it once. */
export interface FrameworkCatalogUnavailable {
  readonly searchedFrom: string
  readonly reason: string
}

/** `null` when the catalogs resolve, else why not — silence here reads as English text. */
export function frameworkCatalogUnavailable(): FrameworkCatalogUnavailable | null {
  if (frameworkCatalogDir() !== null) return null
  const searchedFrom = moduleDir()
  return {
    searchedFrom,
    reason: `no @dominevo/types package and no ${BUNDLED_CATALOG_DIR_NAME}/ directory above ${searchedFrom}; texts fall back to English`,
  }
}

/** Resolved once: the walk reads files, and a hot path asks for the directory per text. */
let resolvedDir: string | null | undefined

function moduleDir(): string {
  return path.dirname(fileURLToPath(import.meta.url))
}

function isBundledCatalogDir(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'caps', `${DEFAULT_CATALOG_LANG}.json`))
}

/** The catalog directory found walking up from `startDir`; exported for the bundled-addon spec. */
export function findFrameworkCatalogDir(startDir: string): string | null {
  let dir = startDir
  for (;;) {
    if (isTypesPackageDir(dir)) return path.join(dir, 'i18n')
    const bundled = path.join(dir, BUNDLED_CATALOG_DIR_NAME)
    if (isBundledCatalogDir(bundled)) return bundled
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

interface CachedLookup {
  readonly lookup: CatalogLookup
  readonly dropped: readonly DroppedTranslation[]
}

const lookups = new Map<string, CachedLookup>()

function cachedLookup(lang: CatalogLang, dir: string | null): CachedLookup {
  const cacheKey = `${dir ?? ''}\u0000${lang}`
  const cached = lookups.get(cacheKey)
  if (cached !== undefined) return cached
  const byNamespace = new Map<string, CatalogFile>()
  const dropped: DroppedTranslation[] = []
  for (const ns of FRAMEWORK_CATALOG_NAMESPACES) {
    const loaded = loadFrameworkCatalog(ns, lang, dir)
    byNamespace.set(ns, loaded.texts)
    dropped.push(...loaded.dropped)
  }
  const built: CachedLookup = { lookup: (ns, key) => byNamespace.get(ns)?.[key], dropped }
  lookups.set(cacheKey, built)
  return built
}

/**
 * A lookup over `caps` and `vocab` for one language, cached per directory and
 * language. English answers nothing: the phrase's own English is the text.
 */
export function frameworkCatalogLookup(
  lang: CatalogLang,
  dir: string | null = frameworkCatalogDir(),
): CatalogLookup {
  return cachedLookup(lang, dir).lookup
}

/**
 * The translations {@link frameworkCatalogLookup} refuses for a language because
 * their recorded English is not the English now (they read as English). The
 * process that owns a logger reports them; this package has none.
 */
export function frameworkCatalogDropped(
  lang: CatalogLang,
  dir: string | null = frameworkCatalogDir(),
): readonly DroppedTranslation[] {
  return cachedLookup(lang, dir).dropped
}
