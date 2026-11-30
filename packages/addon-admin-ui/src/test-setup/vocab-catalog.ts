/**
 * Spec helper: install the real `caps` and `vocab` catalogs of one language into the
 * framework store, the way the admin host does before it mounts. It reads the
 * shipped file directly, so a spec never imports `@dominevo/types/node` (that
 * entry drags the filesystem downloaders into this package's program).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  clearFrameworkStore,
  freshTranslations,
  installFrameworkCatalog,
  type CatalogFile,
} from '@dominevo/types'

function readCatalog(ns: string, lang: string, sources = false): CatalogFile {
  // Specs run with the package directory as the working directory.
  const file = path.resolve(
    process.cwd(),
    '../types/i18n',
    ns,
    sources ? 'sources' : '',
    `${lang}.json`,
  )
  const parsed: CatalogFile = JSON.parse(readFileSync(file, 'utf8'))
  return parsed
}

export function installVocabCatalog(lang: string): void {
  for (const ns of ['caps', 'vocab']) {
    // The filter the admin host applies: a stale or unsourced translation is not served.
    const { kept } = freshTranslations(
      readCatalog(ns, 'en'),
      readCatalog(ns, lang),
      readCatalog(ns, lang, true),
    )
    installFrameworkCatalog(ns, lang, kept)
  }
}

export function clearVocabCatalogs(): void {
  clearFrameworkStore()
}
