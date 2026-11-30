/**
 * The browser's door to the framework catalogs (`caps`, `vocab`; D1112).
 *
 * The admin host loads the active language's files before it mounts, and again
 * BEFORE a language switch resolves, and installs them here through
 * {@link registerFrameworkCatalog}. A page, a widget or a Module Federation
 * remote never imports those JSON files: it calls `vocabTextFor(locale)`, which
 * reads the one process-wide store in `@dominevo/types`. This module lives in
 * the ui-library, the host-shared singleton, so every remote reads the store
 * the host filled.
 *
 * Nothing here re-renders: a catalog is installed before the language it
 * serves is announced, so the render that follows already finds it.
 *
 * English is never stored: a `Phrase` carries it. A lookup that has nothing
 * answers `undefined` and the phrase reads as its English text.
 */
import { clearFrameworkStore, installFrameworkCatalog, type CatalogFile } from '@dominevo/types'
import { normalizeLanguage } from './addon-i18n'

/** Install (or replace) one namespace of one language. */
export function registerFrameworkCatalog(ns: string, lang: string, catalog: CatalogFile): void {
  installFrameworkCatalog(ns, normalizeLanguage(lang), catalog)
}

/** Spec hook: forget every registered catalog. */
export function resetFrameworkCatalogsForTests(): void {
  clearFrameworkStore()
}
