/** The app's own texts, from the addon's catalogues: the viewer's language picks one. */
import type { KitCatalogs, KitCatalogText } from '@dominevo/viewer-kit'
import en from '../../i18n/en.json'
import it from '../../i18n/it.json'
import type { Say } from '../dashboards/widgets/say'
import { useKitCatalog } from './kit-parts'

/** A module constant: the kit builds a text instance per object. */
const CATALOGS: KitCatalogs = { en, it }

/** What a home is called, in every language of the app. */
export const HOME_WORDS: readonly string[] = [en, it].map(
  (catalog) => catalog['dashboardsApp.homeWord'],
)

export const useWords = (): KitCatalogText => useKitCatalog(CATALOGS)

/** The app's catalogue asked by the web page's keys: what both say is worked out once. */
export const sayWith =
  (text: KitCatalogText): Say =>
  (key, vars) =>
    text(key.replace(/^dashboards\./, 'dashboardsApp.'), vars)
