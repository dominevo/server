/**
 * The hub's translation catalogs (D863).
 *
 * Core namespace `server` ships inside this package (`en.json` / `it.json`:
 * user-facing error texts + core schema labels). Every installed addon may add
 * `i18n/<lang>.json` in its package directory; its namespace is its addon id.
 * Every file is validated with zod; a broken file is logged and ignored, never
 * fatal - the English text that travels beside every key is the floor.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  CATALOG_LANGS,
  CatalogFileSchema,
  DEFAULT_CATALOG_LANG,
  interpolate,
  splitTranslationRef,
  type CatalogFile,
  type CatalogLang,
  type CatalogLookup,
  type TranslationParams,
} from '@dominevo/types'
import {
  FRAMEWORK_CATALOG_NAMESPACES,
  frameworkCatalogDir,
  installFrameworkCatalog,
  loadFrameworkCatalog,
} from '@dominevo/types/node'
import serverEn from './en.json'
import serverIt from './it.json'

/** The core namespace: user-facing error texts and core schema labels. */
export const SERVER_NAMESPACE = 'server'

/** `@dominevo/addon-provider-reolink` -> `provider-reolink`; `@dominevo/server/system` -> `system`. */
export function catalogNamespaceOf(packageName: string): string {
  return packageName.replace(/^@dominevo\//, '').replace(/^addon-/, '')
}

/** A catalog warning; `ns` names the namespace (addon) it is about, when there is one. */
export type CatalogWarn = (message: string, ns?: string) => void

export class CatalogRegistry {
  private readonly namespaces = new Map<string, Map<CatalogLang, CatalogFile>>()
  private readonly warnedMissing = new Set<string>()

  constructor(private readonly warn: CatalogWarn = () => undefined) {}

  /** Validates `raw` and installs it; returns false (after warning) when it is not a flat string map. */
  set(ns: string, lang: CatalogLang, raw: unknown, origin: string): boolean {
    const parsed = CatalogFileSchema.safeParse(raw)
    if (!parsed.success) {
      this.warn(
        `i18n catalog ignored (${origin}): ${parsed.error.issues[0]?.message ?? 'invalid'}`,
        ns,
      )
      return false
    }
    const langs = this.namespaces.get(ns) ?? new Map<CatalogLang, CatalogFile>()
    langs.set(lang, parsed.data)
    this.namespaces.set(ns, langs)
    return true
  }

  /** Loads `<packageDir>/i18n/<lang>.json` for every language that has a file. */
  loadAddonDir(ns: string, packageDir: string): void {
    for (const lang of CATALOG_LANGS) {
      const file = path.join(packageDir, 'i18n', `${lang}.json`)
      let text: string
      try {
        text = fs.readFileSync(file, 'utf8')
      } catch {
        continue // an addon without a catalog for this language is normal
      }
      try {
        this.set(ns, lang, JSON.parse(text), file)
      } catch (err: unknown) {
        this.warn(
          `i18n catalog ignored (${file}): ${err instanceof Error ? err.message : 'bad JSON'}`,
          ns,
        )
      }
    }
  }

  /** Drops a namespace (addon uninstalled or redeployed before a reload). */
  clear(ns: string): void {
    this.namespaces.delete(ns)
  }

  /** The text for `ns:key` in `lang`, or `undefined`. Never falls back across languages. */
  lookup(lang: CatalogLang, ns: string, key: string): string | undefined {
    return this.namespaces.get(ns)?.get(lang)?.[key]
  }

  /**
   * The text of a page the hub renders before anyone is signed in: `lang`'s
   * translation, else the catalog's English, else `undefined`. There is no
   * English literal beside the key to fall back on, so a key neither language
   * has is warned ONCE (a missing translation is warned once too) and the
   * caller decides what to show; a page is never blank for it.
   */
  textOrEnglish(lang: CatalogLang, ns: string, key: string): string | undefined {
    const text = this.lookup(lang, ns, key)
    if (text !== undefined) return text
    const english =
      lang === DEFAULT_CATALOG_LANG ? undefined : this.lookup(DEFAULT_CATALOG_LANG, ns, key)
    const id = `${lang}:${ns}:${key}`
    if (!this.warnedMissing.has(id)) {
      this.warnedMissing.add(id)
      this.warn(
        english === undefined
          ? `i18n ${ns}:${key} has no text in ${lang} or English`
          : `i18n ${ns}:${key} has no ${lang} text, English is shown`,
        ns,
      )
    }
    return english
  }

  /**
   * `t(ns, key, params, fallbackEnglish)` - the translation in `lang`, else
   * the English fallback (also interpolated). English is never looked up: the
   * fallback IS the English text.
   */
  t(
    lang: CatalogLang,
    ns: string,
    key: string,
    params: TranslationParams | undefined,
    fallbackEnglish: string,
  ): string {
    const text = lang === DEFAULT_CATALOG_LANG ? undefined : this.lookup(lang, ns, key)
    return interpolate(text ?? fallbackEnglish, params)
  }

  /** A lookup bound to one language, for `localizeConfigTree`. English never substitutes. */
  lookupFor(lang: CatalogLang): CatalogLookup {
    return (ns, key) => (lang === DEFAULT_CATALOG_LANG ? undefined : this.lookup(lang, ns, key))
  }

  /** `t` for a `"ns:key"` reference. */
  tRef(
    lang: CatalogLang,
    ref: string,
    params: TranslationParams | undefined,
    fallbackEnglish: string,
  ): string {
    const parts = splitTranslationRef(ref)
    return parts === null
      ? interpolate(fallbackEnglish, params)
      : this.t(lang, parts.ns, parts.key, params, fallbackEnglish)
  }
}

let shared: CatalogRegistry | null = null

/** Where the hub's registry sends its warnings: set once by the hub's logger. */
let warnSink: CatalogWarn | null = null
/** Warnings raised before a sink existed; flushed when it is set; past the bound only a count is kept. */
const pendingWarnings: PendingCatalogWarning[] = []
/** How many pre-sink warnings the bound refused to keep. */
let droppedPendingWarnings = 0

/** Pre-sink warnings kept; past it only a count survives (a non-hub process never sets a sink). */
export const MAX_PENDING_CATALOG_WARNINGS = 100

interface PendingCatalogWarning {
  readonly message: string
  readonly ns: string | undefined
}

function warnThroughSink(message: string, ns?: string): void {
  if (warnSink !== null) warnSink(message, ns)
  else if (pendingWarnings.length < MAX_PENDING_CATALOG_WARNINGS)
    pendingWarnings.push({ message, ns })
  else droppedPendingWarnings += 1
}

/**
 * Routes the hub registry's warnings (missing translations, dropped catalogs)
 * to the hub's injected logger. The registry is one per process, so the sink
 * is too: whoever first serves text (a pre-auth page, an addon load) reaches
 * the same logger.
 */
export function setCatalogWarnSink(warn: CatalogWarn): void {
  warnSink = warn
  for (const pending of pendingWarnings.splice(0)) warn(pending.message, pending.ns)
  if (droppedPendingWarnings > 0)
    warn(
      `i18n: ${droppedPendingWarnings} more catalog warning(s) raised before the logger existed were dropped`,
    )
  droppedPendingWarnings = 0
}

/**
 * Registers `caps` and `vocab` from the types package directory (D1112). A
 * translation whose recorded source hash is not the hash of the English text
 * is dropped, with a warning: English is served instead of a stale text.
 */
function registerFrameworkCatalogs(
  registry: CatalogRegistry,
  warn: CatalogWarn,
  dir: string | null,
  installInStore: boolean,
): void {
  if (dir === null) {
    warn('i18n framework catalogs not found: @dominevo/types/i18n is missing on disk')
    return
  }
  for (const ns of FRAMEWORK_CATALOG_NAMESPACES) {
    for (const lang of CATALOG_LANGS) {
      const { texts, dropped } = loadFrameworkCatalog(ns, lang, dir)
      registry.set(ns, lang, texts, `${ns}/${lang}`)
      // The vocabulary reader (`vocabTextFor`) asks the process-wide store: the hub fills it.
      if (installInStore) installFrameworkCatalog(ns, lang, texts)
      if (dropped.length > 0) {
        const keys = dropped.map((d) => `${d.key} (${d.reason})`).join(', ')
        warn(`i18n ${ns}/${lang}: ${dropped.length} translation(s) dropped, not fresh: ${keys}`, ns)
      }
    }
  }
}

/**
 * A fresh registry holding the core `server` namespace and the framework
 * `caps` / `vocab` namespaces (specs build their own; `frameworkDir` is the
 * spec seam for the types package's `i18n/` directory).
 */
export function createCoreCatalogRegistry(
  warn: CatalogWarn = () => undefined,
  frameworkDir: string | null = frameworkCatalogDir(),
  installInStore = false,
): CatalogRegistry {
  const registry = new CatalogRegistry(warn)
  registry.set(SERVER_NAMESPACE, 'en', serverEn, 'server/en.json')
  registry.set(SERVER_NAMESPACE, 'it', serverIt, 'server/it.json')
  registerFrameworkCatalogs(registry, warn, frameworkDir, installInStore)
  return registry
}

/** The hub's one registry, core catalogs preloaded. */
export function getCatalogRegistry(): CatalogRegistry {
  if (shared === null)
    shared = createCoreCatalogRegistry(warnThroughSink, frameworkCatalogDir(), true)
  return shared
}

/** Spec hook: forget the shared registry. */
export function resetCatalogRegistryForTests(): void {
  shared = null
  warnSink = null
  pendingWarnings.length = 0
  droppedPendingWarnings = 0
}
