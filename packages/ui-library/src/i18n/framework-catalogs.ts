/**
 * The browser's store of the framework catalogs (`caps`, `vocab`; D1112).
 *
 * One flat catalog per (namespace, language), installed ONLY through
 * {@link registerFrameworkCatalog}: the admin host loads the active language's
 * files from `@dominevo/types/i18n/<ns>/<lang>.json` before it mounts, and
 * again when the language switches. A page, a widget or a Module Federation
 * remote never imports those JSON files; it asks {@link useCatalogLookup}. This
 * module lives in the ui-library, the host-shared singleton, so every remote
 * reads the one store the host filled.
 *
 * English is never stored: a `Phrase` carries it. A lookup that has nothing
 * answers `undefined` and the phrase reads as its English text.
 */
import { useMemo, useSyncExternalStore } from 'react'
import {
  clearFrameworkStore,
  installFrameworkCatalog,
  type CatalogFile,
  type CatalogLookup,
} from '@dominevo/types'
import { currentAddonLanguage, normalizeLanguage, subscribeAddonI18n } from './addon-i18n'

const catalogs = new Map<string, Map<string, CatalogFile>>()
const listeners = new Set<() => void>()
let version = 0

/** Install (or replace) one namespace of one language. Subscribers re-render. */
export function registerFrameworkCatalog(ns: string, lang: string, catalog: CatalogFile): void {
  const language = normalizeLanguage(lang)
  const byNamespace = catalogs.get(language) ?? new Map<string, CatalogFile>()
  byNamespace.set(ns, catalog)
  catalogs.set(language, byNamespace)
  // The vocabulary reads (`vocabTextFor`) go through the types store: one fill serves both.
  installFrameworkCatalog(ns, language, catalog)
  version += 1
  for (const listener of listeners) listener()
}

/** A lookup over what is registered for `lang`, read at call time. */
export function frameworkLookupFor(lang: string): CatalogLookup {
  const language = normalizeLanguage(lang)
  return (ns, key) => catalogs.get(language)?.get(ns)?.[key]
}

/** Changes whenever a rendered phrase could differ (new catalog, new language). */
export function frameworkCatalogSnapshot(): string {
  return `${currentAddonLanguage()}#${version}`
}

/** Subscribe to catalog registrations AND to the host switching language. */
export function subscribeFrameworkCatalogs(listener: () => void): () => void {
  listeners.add(listener)
  const stopLanguage = subscribeAddonI18n(listener)
  return () => {
    listeners.delete(listener)
    stopLanguage()
  }
}

/**
 * The lookup for the language the page shows. A new function whenever the
 * language or a catalog changes, so a memo that depends on it recomputes.
 */
export function useCatalogLookup(): CatalogLookup {
  const snapshot = useSyncExternalStore(
    subscribeFrameworkCatalogs,
    frameworkCatalogSnapshot,
    frameworkCatalogSnapshot,
  )
  // `snapshot` is the cache key: it is the only thing that changes the answer.
  return useMemo(() => frameworkLookupFor(currentAddonLanguage()), [snapshot])
}

/** Spec hook: forget every registered catalog. */
export function resetFrameworkCatalogsForTests(): void {
  catalogs.clear()
  clearFrameworkStore()
  version += 1
}
