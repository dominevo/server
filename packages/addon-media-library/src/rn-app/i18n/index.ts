import { EN } from './en.js'
import { IT } from './it.js'
import { createTranslate, type MediaCatalog, type Translate } from './translate.js'

/** The catalogs the app ships, each naming its own language. */
const CATALOGS: readonly MediaCatalog[] = [EN, IT]

/** The translator for a resolved viewer language; a language the app has no catalog for reads English. */
export function translatorFor(language: string): Translate {
  return createTranslate(CATALOGS.find((c) => c.locale === language) ?? EN, EN)
}

export { EN, IT }
export type { Translate }
