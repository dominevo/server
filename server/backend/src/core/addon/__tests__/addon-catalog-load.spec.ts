import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createCoreCatalogRegistry } from '@dominevo/server/system'
import { loadPackageCatalogs } from '../addon-catalog-load.js'

function packageDirWith(texts: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-load-'))
  fs.mkdirSync(path.join(dir, 'i18n'))
  fs.writeFileSync(path.join(dir, 'i18n', 'en.json'), JSON.stringify(texts))
  return dir
}

describe('loadPackageCatalogs', () => {
  it('never wipes the bundled server namespace when @dominevo/server is loaded', () => {
    const registry = createCoreCatalogRegistry(undefined, null)
    const before = registry.lookup('en', 'server', 'app.refused.title')
    expect(before).toBeDefined()
    const emptyClosure = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-load-'))
    loadPackageCatalogs(registry, '@dominevo/server', emptyClosure)
    expect(registry.lookup('en', 'server', 'app.refused.title')).toBe(before)
  })

  it('still replaces an addon namespace on reload', () => {
    const registry = createCoreCatalogRegistry(undefined, null)
    loadPackageCatalogs(registry, '@dominevo/addon-foo', packageDirWith({ a: 'one' }))
    loadPackageCatalogs(registry, '@dominevo/addon-foo', packageDirWith({ b: 'two' }))
    expect(registry.lookup('en', 'foo', 'a')).toBeUndefined()
    expect(registry.lookup('en', 'foo', 'b')).toBe('two')
  })
})
