import enJson from '../../i18n/en.json'
import itJson from '../../i18n/it.json'
import { APP_EN, APP_IT } from './app-strings.js'
import { flattenCatalog } from './flatten.js'
import { createTranslate, type CcuCatalog, type Translate } from './translate.js'

/** The page's catalogs plus the app's own strings, one flat map per language. */
export const EN: CcuCatalog = { locale: 'en', strings: { ...flattenCatalog(enJson), ...APP_EN } }
export const IT: CcuCatalog = { locale: 'it', strings: { ...flattenCatalog(itJson), ...APP_IT } }

const CATALOGS: readonly CcuCatalog[] = [EN, IT]

/** The translator for a resolved viewer language; a language the app has no catalog for reads English. */
export function translatorFor(language: string): Translate {
  return createTranslate(CATALOGS.find((c) => c.locale === language) ?? EN, EN)
}

export type { Translate }
