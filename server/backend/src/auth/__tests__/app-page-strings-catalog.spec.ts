/**
 * The pre-auth pages read their words from the `server` catalog: both
 * languages hold the same `app.*` keys, every key `appStrings` reads exists in
 * both (a raw key never reaches a page), and a miss reaches the hub's logger.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  getCatalogRegistry,
  resetCatalogRegistryForTests,
  SERVER_NAMESPACE,
  setCatalogWarnSink,
} from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStrings } from '../app-page-strings.js'

const CATALOG_DIR = path.resolve(__dirname, '../../../../../packages/system/src/i18n')

function readCatalog(lang: 'en' | 'it'): Record<string, string> {
  const parsed: unknown = JSON.parse(readFileSync(path.join(CATALOG_DIR, `${lang}.json`), 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`${lang}.json is not a map`)
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === 'string') out[key] = value
  }
  return out
}

const appKeys = (catalog: Record<string, string>): string[] =>
  Object.keys(catalog)
    .filter((key) => key.startsWith('app.'))
    .sort()

beforeEach(() => resetCatalogRegistryForTests())
afterEach(() => resetCatalogRegistryForTests())

describe('the app.* catalog keys', () => {
  it('are the same set in English and Italian', () => {
    const en = appKeys(readCatalog('en'))
    expect(en.length).toBeGreaterThan(0)
    expect(appKeys(readCatalog('it'))).toEqual(en)
  })

  it('include every key appStrings reads, in both languages', () => {
    const read = new Set<string>()
    const registry = getCatalogRegistry()
    const original = registry.textOrEnglish.bind(registry)
    vi.spyOn(registry, 'textOrEnglish').mockImplementation((lang, ns, key) => {
      read.add(key)
      return original(lang, ns, key)
    })
    appStrings('en')
    expect(read.size).toBeGreaterThan(0)
    const en = readCatalog('en')
    const it = readCatalog('it')
    expect([...read].filter((key) => en[key] === undefined)).toEqual([])
    expect([...read].filter((key) => it[key] === undefined)).toEqual([])
  })
})

describe('a missing app.* text on a pre-auth page', () => {
  it('renders English and reaches the hub logger once, even when the pages are the first caller', () => {
    const warned: string[] = []
    setCatalogWarnSink((message) => warned.push(message))
    const registry = getCatalogRegistry()
    const { 'app.confirm.title': dropped, ...rest } = readCatalog('it')
    expect(dropped).toBeDefined()
    registry.set(SERVER_NAMESPACE, 'it', rest, 'spec')

    const first = appStrings('it')
    appStrings('it')
    expect(first.confirm.title).toBe(readCatalog('en')['app.confirm.title'])
    expect(warned.filter((m) => m.includes('app.confirm.title'))).toHaveLength(1)
  })

  it('keeps a warning raised before the logger existed', () => {
    const registry = getCatalogRegistry()
    const { 'app.confirm.title': _dropped, ...rest } = readCatalog('it')
    registry.set(SERVER_NAMESPACE, 'it', rest, 'spec')
    appStrings('it')
    const warned: string[] = []
    setCatalogWarnSink((message) => warned.push(message))
    expect(warned.filter((m) => m.includes('app.confirm.title'))).toHaveLength(1)
  })
})
