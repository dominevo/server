/**
 * use-intercom-text — the app's sentences, from the app's own catalogues (`i18n/en.json`, `i18n/it.json`, host API 25):
 * the viewer's language picks the catalogue, English answers a key the language lacks, and a key nobody has answers
 * itself. The keys keep the viewer's `v2.intercom.*` names and the wording its screen used.
 */
import type { KitCatalog, KitCatalogs, KitTextVars } from '@dominevo/viewer-kit'
import en from '../../../i18n/en.json'
import it from '../../../i18n/it.json'
import { useKitCatalog } from './kit-parts.js'

const PREFIX = 'v2.intercom.'

/** The package catalogue also carries the other apps' sentences: this app hands the kit only its own. */
function own(catalog: KitCatalog): KitCatalog {
  return Object.fromEntries(Object.entries(catalog).filter(([key]) => key.startsWith(PREFIX)))
}

/** One module constant: the kit builds a text instance per object, so the object must not change between renders. */
export const INTERCOM_CATALOGS: KitCatalogs = { en: own(en), it: own(it) }

export type IntercomText = (key: string, vars?: KitTextVars) => string

export function useIntercomText(): IntercomText {
  return useKitCatalog(INTERCOM_CATALOGS)
}
