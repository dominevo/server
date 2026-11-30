/**
 * The process-wide store of the framework catalogs (`caps`, `vocab`; D1112).
 *
 * Whoever loads a catalog installs it here once (the admin host for the browser,
 * the hub's registry for the hub, a spec for itself); every reader that is not
 * handed an explicit lookup reads from it. The store lives on `globalThis`
 * under a registered symbol, so a second copy of this module (an addon bundles
 * the bare `@dominevo/types` entry) reads the same catalogs the host installed
 * instead of an empty one.
 *
 * English is never stored: a `Phrase` carries it. An unknown language or key
 * answers `undefined`, and the phrase reads as its English text.
 */
import type { CatalogFile, CatalogLookup } from './translation.js'

type FrameworkStore = Map<string, Map<string, CatalogFile>>

const STORE_SLOT = Symbol.for('dominevo.frameworkCatalogs')

function storeOf(): FrameworkStore {
  const existing: unknown = Reflect.get(globalThis, STORE_SLOT)
  if (existing instanceof Map) return existing
  const created: FrameworkStore = new Map()
  Reflect.set(globalThis, STORE_SLOT, created)
  return created
}

/** Install (or replace) one namespace of one language. */
export function installFrameworkCatalog(ns: string, lang: string, catalog: CatalogFile): void {
  const store = storeOf()
  const byNamespace = store.get(lang) ?? new Map<string, CatalogFile>()
  byNamespace.set(ns, catalog)
  store.set(lang, byNamespace)
}

/** A lookup over what is installed for `lang`, read at call time. */
export function frameworkStoreLookup(lang: string): CatalogLookup {
  return (ns, key) => storeOf().get(lang)?.get(ns)?.[key]
}

/** Spec hook: forget every installed catalog. */
export function clearFrameworkStore(): void {
  storeOf().clear()
}
