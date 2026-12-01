import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { sourceHash } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import {
  catalogNamespaceOf,
  CatalogRegistry,
  createCoreCatalogRegistry,
  getCatalogRegistry,
  MAX_PENDING_CATALOG_WARNINGS,
  resetCatalogRegistryForTests,
  SERVER_NAMESPACE,
  setCatalogWarnSink,
} from '../catalog-registry.js'

const dirs: string[] = []
function addonDir(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-spec-'))
  dirs.push(dir)
  fs.mkdirSync(path.join(dir, 'i18n'))
  for (const [name, body] of Object.entries(files))
    fs.writeFileSync(path.join(dir, 'i18n', name), body)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('CatalogRegistry', () => {
  it('translates for it and falls back to the English text for en, an unknown key and an unknown namespace', () => {
    const reg = new CatalogRegistry()
    reg.set('demo', 'it', { 'a.label': 'Ciao {name}' }, 'test')
    expect(reg.t('it', 'demo', 'a.label', { name: 'Alice' }, 'Hello')).toBe('Ciao Alice')
    expect(reg.t('en', 'demo', 'a.label', undefined, 'Hello')).toBe('Hello')
    expect(reg.t('it', 'demo', 'missing', undefined, 'Hello')).toBe('Hello')
    expect(reg.t('it', 'nope', 'a.label', undefined, 'Hello')).toBe('Hello')
  })

  it('textOrEnglish: the translation, else the catalog English, else undefined, each miss warned once', () => {
    const warnings: string[] = []
    const reg = new CatalogRegistry((m) => warnings.push(m))
    reg.set('demo', 'en', { a: 'Hello', b: 'Only English' }, 'test')
    reg.set('demo', 'it', { a: 'Ciao' }, 'test')
    expect(reg.textOrEnglish('it', 'demo', 'a')).toBe('Ciao')
    expect(reg.textOrEnglish('en', 'demo', 'a')).toBe('Hello')
    expect(warnings).toEqual([])
    expect(reg.textOrEnglish('it', 'demo', 'b')).toBe('Only English')
    expect(reg.textOrEnglish('it', 'demo', 'b')).toBe('Only English')
    expect(warnings).toHaveLength(1)
    expect(reg.textOrEnglish('it', 'demo', 'nope')).toBeUndefined()
    expect(reg.textOrEnglish('it', 'demo', 'nope')).toBeUndefined()
    expect(warnings).toHaveLength(2)
    expect(new CatalogRegistry().textOrEnglish('en', 'demo', 'a')).toBeUndefined()
  })

  it('loads an addon directory and ignores a broken file with a warning', () => {
    const warnings: string[] = []
    const reg = new CatalogRegistry((m) => warnings.push(m))
    const dir = addonDir({ 'it.json': '{"k":"valore"}', 'en.json': '{ not json' })
    reg.loadAddonDir('demo', dir)
    expect(reg.lookup('it', 'demo', 'k')).toBe('valore')
    expect(reg.lookup('en', 'demo', 'k')).toBeUndefined()
    expect(warnings).toHaveLength(1)
  })

  it('rejects a file that is not a flat string map', () => {
    const warnings: string[] = []
    const reg = new CatalogRegistry((m) => warnings.push(m))
    expect(reg.set('demo', 'it', { nested: { a: 'b' } }, 'bad.json')).toBe(false)
    expect(reg.lookup('it', 'demo', 'nested')).toBeUndefined()
    expect(warnings[0]).toContain('bad.json')
  })

  it('an addon without an i18n directory is silent', () => {
    const warnings: string[] = []
    const reg = new CatalogRegistry((m) => warnings.push(m))
    reg.loadAddonDir('demo', os.tmpdir() + '/definitely-missing-' + Date.now())
    expect(warnings).toEqual([])
  })

  it('clear forgets a namespace', () => {
    const reg = new CatalogRegistry()
    reg.set('demo', 'it', { k: 'v' }, 't')
    reg.clear('demo')
    expect(reg.lookup('it', 'demo', 'k')).toBeUndefined()
  })
})

describe('catalogNamespaceOf', () => {
  it('names a package by its short name', () => {
    expect(catalogNamespaceOf('@dominevo/addon-provider-reolink')).toBe('provider-reolink')
    expect(catalogNamespaceOf('@dominevo/server')).toBe('server')
  })
})

describe('core framework catalogs (caps, vocab)', () => {
  const EN = { 'switch.on': 'Turn on', 'switch.off': 'Turn off', 'dim.label': 'Dim' }

  function frameworkDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'framework-i18n-'))
    dirs.push(dir)
    const write = (rel: string, body: unknown): void => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      fs.writeFileSync(path.join(dir, rel), JSON.stringify(body))
    }
    write('caps/en.json', EN)
    write('caps/it.json', {
      'switch.on': 'Accendi',
      'switch.off': 'Spegni',
      'dim.label': 'Attenua',
    })
    write('caps/sources/it.json', {
      'switch.on': sourceHash('Turn on'),
      'switch.off': sourceHash('Switch off'),
    })
    write('vocab/en.json', { 'state.on': 'On' })
    write('vocab/it.json', { 'state.on': 'Acceso' })
    write('vocab/sources/it.json', { 'state.on': sourceHash('On') })
    return dir
  }

  it('registers both namespaces from the types package directory', () => {
    const reg = createCoreCatalogRegistry(undefined, frameworkDir())
    expect(reg.lookup('it', 'caps', 'switch.on')).toBe('Accendi')
    expect(reg.lookup('it', 'vocab', 'state.on')).toBe('Acceso')
  })

  it('does not serve a stale translation, nor one with no source entry: English is served', () => {
    const warnings: string[] = []
    const reg = createCoreCatalogRegistry((m) => warnings.push(m), frameworkDir())
    expect(reg.lookup('it', 'caps', 'switch.off')).toBeUndefined()
    expect(reg.lookup('it', 'caps', 'dim.label')).toBeUndefined()
    expect(reg.t('it', 'caps', 'switch.off', undefined, 'Turn off')).toBe('Turn off')
    expect(warnings.join('\n')).toContain('caps/it')
    expect(warnings.join('\n')).toContain('2 translation(s) dropped')
  })

  it('the shipped (empty) catalogs register without a warning', () => {
    const warnings: string[] = []
    createCoreCatalogRegistry((m) => warnings.push(m))
    expect(warnings).toEqual([])
  })
})

describe('core server catalog', () => {
  it('ships the server namespace in Italian', () => {
    const reg = createCoreCatalogRegistry()
    expect(reg.lookup('it', SERVER_NAMESPACE, 'auth.invalid-credentials')).toBe(
      'Credenziali non valide',
    )
  })
})

describe('catalog warnings name the namespace they are about', () => {
  afterEach(() => resetCatalogRegistryForTests())

  it('an invalid, a broken-JSON and a missing-text warning each carry the addon namespace', () => {
    const seen: Array<{ message: string; ns: string | undefined }> = []
    const reg = new CatalogRegistry((message, ns) => seen.push({ message, ns }))
    reg.set('demo', 'it', { nested: { a: 'b' } }, 'bad.json')
    reg.loadAddonDir('other', addonDir({ 'en.json': '{ not json' }))
    reg.textOrEnglish('it', 'third', 'k')
    expect(seen.map((w) => w.ns)).toEqual(['demo', 'other', 'third'])
  })

  it('keeps the shared registry warning namespace through the hub sink', () => {
    const seen: Array<string | undefined> = []
    setCatalogWarnSink((_message, ns) => seen.push(ns))
    getCatalogRegistry().set('demo', 'it', { nested: { a: 'b' } }, 'bad.json')
    expect(seen).toEqual(['demo'])
  })

  it('bounds the warnings kept before a sink exists and says how many it dropped', () => {
    const extra = 5
    const registry = getCatalogRegistry()
    for (let i = 0; i < MAX_PENDING_CATALOG_WARNINGS + extra; i++)
      registry.set(`ns${i}`, 'it', { nested: { a: 'b' } }, `f${i}.json`)
    const seen: Array<{ message: string; ns: string | undefined }> = []
    setCatalogWarnSink((message, ns) => seen.push({ message, ns }))
    expect(seen).toHaveLength(MAX_PENDING_CATALOG_WARNINGS + 1)
    expect(seen[0]?.ns).toBe('ns0')
    expect(seen[MAX_PENDING_CATALOG_WARNINGS]?.message).toContain(`${extra}`)
  })
})
