/**
 * Loads the framework catalogs (`caps`, `vocab`; D1112) of a language into the
 * store the vocabulary readers use, before the app mounts and BEFORE a language
 * switch resolves, so a phrase never renders in the wrong language.
 *
 * This is the ONLY place that names the catalog files. A language is a set of
 * lazy chunks (`import.meta.glob`, no `eager`), fetched only when it is shown.
 * Besides the translations, the English catalog and the hashes the translations
 * were made from are fetched, because a translation whose English moved on is
 * never served (`freshTranslations`, the same filter the hub applies): the
 * browser falls back to the phrase's English instead. Addon pages (Module
 * Federation remotes) never import the JSON; they call `vocabTextFor`.
 */
import {
  CatalogFileSchema,
  DEFAULT_LOCALE,
  freshTranslations,
  type CatalogFile,
} from '@dominevo/types'
import { registerFrameworkCatalog } from '@dominevo/ui-library'
import i18n from './index'

/** The catalog files by path, each fetched on demand. */
export type CatalogLoaders = Readonly<Record<string, () => Promise<unknown>>>

const CATALOG_LOADERS: CatalogLoaders = import.meta.glob(
  '../../../types/i18n/{caps,vocab}/{*.json,sources/*.json}',
  { import: 'default' },
)

const CATALOG_PATH = /\/i18n\/(caps|vocab)\/(sources\/)?([A-Za-z-]+)\.json$/

/** There is no browser-side logger in the admin UI; a catalog problem is reported here, once, on the console. */
function reportCatalogProblem(message: string): void {
  console.warn(`framework catalogs: ${message}`)
}

interface CatalogFileRef {
  readonly ns: string
  readonly kind: 'text' | 'sources'
  readonly language: string
  readonly load: () => Promise<unknown>
}

function catalogRefs(loaders: CatalogLoaders): readonly CatalogFileRef[] {
  return Object.entries(loaders).flatMap(([file, load]) => {
    const match = CATALOG_PATH.exec(file)
    if (match === null) return []
    return [
      {
        ns: match[1] ?? '',
        kind: match[2] === undefined ? ('text' as const) : ('sources' as const),
        language: match[3] ?? '',
        load,
      },
    ]
  })
}

async function readCatalog(ref: CatalogFileRef | undefined): Promise<CatalogFile> {
  if (ref === undefined) return {}
  const parsed = CatalogFileSchema.safeParse(await ref.load())
  if (parsed.success) return parsed.data
  reportCatalogProblem(`${ref.ns}/${ref.language} ignored: not a flat map of text`)
  return {}
}

async function loadNamespace(
  ns: string,
  language: string,
  refs: readonly CatalogFileRef[],
): Promise<void> {
  const own = refs.filter((ref) => ref.ns === ns)
  const pick = (kind: CatalogFileRef['kind'], lang: string): CatalogFileRef | undefined =>
    own.find((ref) => ref.kind === kind && ref.language === lang)
  const [english, translated, sources] = await Promise.all([
    readCatalog(pick('text', DEFAULT_LOCALE)),
    readCatalog(pick('text', language)),
    readCatalog(pick('sources', language)),
  ])
  const { kept, dropped } = freshTranslations(english, translated, sources)
  if (dropped.length > 0) {
    reportCatalogProblem(
      `${ns}/${language}: ${dropped.length} translation(s) not served (stale or unsourced)`,
    )
  }
  registerFrameworkCatalog(ns, language, kept)
}

/** Fetches, filters and registers every framework namespace of `lang`. English has nothing to fetch. */
export async function loadFrameworkCatalogs(
  lang: string,
  loaders: CatalogLoaders = CATALOG_LOADERS,
): Promise<void> {
  const language = lang.split(/[-_]/)[0]?.toLowerCase() ?? DEFAULT_LOCALE
  if (language === DEFAULT_LOCALE) return
  const refs = catalogRefs(loaders)
  const namespaces = [
    ...new Set(refs.filter((ref) => ref.language === language).map((ref) => ref.ns)),
  ]
  await Promise.all(namespaces.map((ns) => loadNamespace(ns, language, refs)))
}

/** The newest switch asked for; a slower, older one must not announce its language after it. */
let latestSwitch = 0

/**
 * Switches the UI language: the catalogs of the new language are installed
 * first, then i18next announces it, so the render that follows already finds
 * every phrase translated. The only caller of `i18n.changeLanguage`. Of two
 * switches in flight only the newest announces its language.
 */
export async function switchUiLanguage(
  lang: string,
  loaders: CatalogLoaders = CATALOG_LOADERS,
): Promise<void> {
  latestSwitch += 1
  const mine = latestSwitch
  try {
    await loadFrameworkCatalogs(lang, loaders)
  } catch (err: unknown) {
    // A failed load leaves the English text, which is what a phrase falls back to.
    reportCatalogProblem(`${lang} not loaded: ${String(err)}`)
  }
  if (mine !== latestSwitch) return
  await i18n.changeLanguage(lang)
}

/** Loads the language the app starts in; the promise settles when it has. */
export async function bootFrameworkCatalogs(): Promise<void> {
  try {
    await loadFrameworkCatalogs(i18n.language)
  } catch (err: unknown) {
    reportCatalogProblem(`${i18n.language} not loaded: ${String(err)}`)
  }
}
