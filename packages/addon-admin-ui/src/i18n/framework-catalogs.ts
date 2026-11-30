/**
 * Loads the framework catalogs (`caps`, `vocab`; D1112) of the active language
 * into the ui-library store, before the app mounts and again on a language
 * switch, so a phrase never flashes in English.
 *
 * This is the ONLY place that names the catalog files. Each language is a lazy
 * chunk (`import.meta.glob`, no `eager`), fetched only when that language is
 * shown; English has no file to fetch because a `Phrase` carries it. Addon
 * pages (Module Federation remotes) read the store through `useCatalogLookup`
 * and never import the JSON themselves.
 */
import { CatalogFileSchema, DEFAULT_LOCALE } from '@dominevo/types'
import { registerFrameworkCatalog } from '@dominevo/ui-library'
import i18n from './index'

const CATALOG_LOADERS = import.meta.glob(
  ['@dominevo/types/i18n/{caps,vocab}/*.json', '!@dominevo/types/i18n/*/en.json'],
  { import: 'default' },
)

const CATALOG_PATH = /\/i18n\/(caps|vocab)\/([A-Za-z-]+)\.json$/

/** Fetches and registers every framework namespace of `lang`. English has nothing to fetch. */
export async function loadFrameworkCatalogs(lang: string): Promise<void> {
  const language = lang.split(/[-_]/)[0]?.toLowerCase() ?? DEFAULT_LOCALE
  if (language === DEFAULT_LOCALE) return
  const loads = Object.entries(CATALOG_LOADERS).flatMap(([file, load]) => {
    const match = CATALOG_PATH.exec(file)
    if (match === null || match[2] !== language) return []
    const ns = match[1] ?? ''
    return [
      load().then((raw) => {
        const parsed = CatalogFileSchema.safeParse(raw)
        if (parsed.success) registerFrameworkCatalog(ns, language, parsed.data)
        else console.warn(`framework catalog ${ns}/${language} ignored: not a flat map of text`)
      }),
    ]
  })
  await Promise.all(loads)
}

/**
 * Loads the language the app starts in and follows every later switch. The
 * returned promise settles when the first load has; a failed load leaves the
 * English text, which is what a phrase falls back to.
 */
export async function bootFrameworkCatalogs(): Promise<void> {
  i18n.on('languageChanged', (lng: string) => {
    void loadFrameworkCatalogs(lng).catch((err: unknown) => {
      console.warn(`framework catalogs for ${lng} not loaded: ${String(err)}`)
    })
  })
  try {
    await loadFrameworkCatalogs(i18n.language)
  } catch (err: unknown) {
    console.warn(`framework catalogs for ${i18n.language} not loaded: ${String(err)}`)
  }
}
