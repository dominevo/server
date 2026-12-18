import type { CatalogLang, CatalogLookup } from '@dominevo/types'
import serverIt from '../../../i18n/it.json'

/** The core namespace of the catalogs bundled in this package (`server`). */
const SERVER_NS = 'server'

const ITALIAN: Readonly<Record<string, string>> = serverIt

/**
 * A lookup over the catalog this package ships: the texts of the folded
 * personal-devices addon live in the `server` namespace (`personalDevicesAddon.*`),
 * which no installed addon directory holds, so the installed-addons lookup would
 * read every one of them as English. English answers nothing: the phrase carries it.
 */
export function serverCatalogLookup(lang: CatalogLang): CatalogLookup {
  if (lang !== 'it') return () => undefined
  return (ns, key) => (ns === SERVER_NS ? ITALIAN[key] : undefined)
}
