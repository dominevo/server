import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { frameworkCatalogSnapshot } from '@dominevo/ui-library'
import { loadFrameworkCatalogs } from '../framework-catalogs'

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

function productSources(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__')
      continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) productSources(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.spec\./.test(entry.name)) out.push(full)
  }
  return out
}

describe('admin framework catalog loader', () => {
  it('registers the catalogs of the active language into the shared store', async () => {
    const before = frameworkCatalogSnapshot()
    await loadFrameworkCatalogs('it')
    expect(frameworkCatalogSnapshot()).not.toBe(before)
  })

  it('loads nothing for English: the phrase carries it', async () => {
    const before = frameworkCatalogSnapshot()
    await loadFrameworkCatalogs('en')
    expect(frameworkCatalogSnapshot()).toBe(before)
  })

  it('is the only file of any package that imports the framework catalog JSON', () => {
    // A Module Federation remote that imported the JSON itself would bundle its own copy
    // and miss the host's language switch; it reads the ui-library store instead.
    const importers = fs
      .readdirSync(PACKAGES_DIR)
      .flatMap((pkg) => {
        const src = path.join(PACKAGES_DIR, pkg, 'src')
        return fs.existsSync(src) ? productSources(src) : []
      })
      .filter((file) =>
        /(?:from|import|glob)\s*\(?\s*\[?\s*['"][^'"]*types\/i18n\//.test(
          fs.readFileSync(file, 'utf8'),
        ),
      )
      .map((file) => path.relative(PACKAGES_DIR, file))
    expect(importers).toEqual(['addon-admin-ui/src/i18n/framework-catalogs.ts'])
  })
})
