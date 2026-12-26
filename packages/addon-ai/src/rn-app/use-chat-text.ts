/**
 * use-chat-text — the app's sentences, from the addon's own catalogues (`i18n/en.json`, `i18n/it.json`): the viewer's
 * language picks the catalogue, English answers a key the language lacks.
 */
import type { KitCatalog, KitCatalogs, KitTextVars } from '@dominevo/viewer-kit'
import en from '../../i18n/en.json'
import it from '../../i18n/it.json'
import { useKitCatalog } from './kit-parts.js'

const PREFIX = 'chat.'

/** The package catalogue also carries the admin's sentences: this app hands the kit only its own. */
function own(catalog: KitCatalog): KitCatalog {
  return Object.fromEntries(Object.entries(catalog).filter(([key]) => key.startsWith(PREFIX)))
}

const PACKAGE_CATALOGS: KitCatalogs = { en, it }

/** One module constant: the kit builds a text instance per object, so the object must not change between renders. */
export const CHAT_CATALOGS: KitCatalogs = {
  ...Object.fromEntries(
    Object.entries(PACKAGE_CATALOGS).map(([language, catalog]) => [language, own(catalog)]),
  ),
  en: own(en),
}

export type ChatText = (key: string, vars?: KitTextVars) => string

export function useChatText(): ChatText {
  return useKitCatalog(CHAT_CATALOGS)
}

/** For a sentence that may start with a slot ("{{device}} cannot answer"). */
export function sentence(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1)
}
