/**
 * A self-contained addon inlines `@dominevo/types/node`, whose catalog lookup
 * walks up from the module to the `@dominevo/types` package dir. On a node the
 * addon lives under `<dataDir>/addons/`, with no such ancestor, so every
 * translated noun fell back to English with no warning (planning#851). When the
 * bundle carries that lookup, copy the catalogs of the SAME `@dominevo/types`
 * the code was bundled from into `<outDir>/framework-catalogs`, where the walk
 * finds them. An addon that does not use the lookup gets nothing.
 *
 * "Carries the lookup" is read from what the bundler says it bundled (the
 * module ids of the lookup's source file), and from the emitted code only as a
 * second signal that tolerates any quote style a minifier picks. Either one is
 * enough, so neither a renamed file nor a re-quoted literal turns the copy off.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Plugin } from 'vite'

/** The directory the lookup finds beside the addon; the same literal as `BUNDLED_CATALOG_DIR_NAME`. */
export const BUNDLED_CATALOG_DIR = 'framework-catalogs'

const LOOKUP_MODULE = /[\\/]framework-catalogs-node\.[cm]?[jt]s$/
const LOOKUP_LITERAL = /(['"`])framework-catalogs\1/

/** What the trigger reads of one emitted chunk. */
export interface BundledChunk {
  readonly code: string
  readonly moduleIds: readonly string[]
}

/** Whether any chunk of the bundle holds the framework catalog lookup. */
export function bundleCarriesCatalogLookup(chunks: readonly BundledChunk[]): boolean {
  return chunks.some(
    (chunk) =>
      chunk.moduleIds.some((id) => LOOKUP_MODULE.test(id)) || LOOKUP_LITERAL.test(chunk.code),
  )
}

export function bundledFrameworkCatalogs(outDir: string): Plugin {
  let needed = false
  return {
    name: 'dominevo-bundled-framework-catalogs',
    generateBundle(_options, bundle) {
      const chunks: BundledChunk[] = []
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk') chunks.push({ code: output.code, moduleIds: output.moduleIds })
      }
      if (bundleCarriesCatalogLookup(chunks)) needed = true
    },
    closeBundle() {
      if (!needed) return
      const source = path.resolve(process.cwd(), '../types/i18n')
      if (!fs.existsSync(path.join(source, 'caps', 'en.json'))) {
        throw new Error(`framework catalogs not found at ${source} (build packages/types first)`)
      }
      fs.cpSync(source, path.resolve(process.cwd(), outDir, BUNDLED_CATALOG_DIR), {
        recursive: true,
      })
    },
  }
}
