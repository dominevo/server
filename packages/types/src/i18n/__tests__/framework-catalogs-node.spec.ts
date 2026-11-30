import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  frameworkCatalogDir,
  frameworkCatalogLookup,
  loadFrameworkCatalog,
} from '../framework-catalogs-node.js'
import { sourceHash } from '../source-hash.js'

const dirs: string[] = []

function catalogDir(files: Readonly<Record<string, unknown>>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'framework-catalog-'))
  dirs.push(dir)
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), JSON.stringify(body))
  }
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const EN = { 'switch.on': 'Turn on', 'switch.off': 'Turn off', 'dim.label': 'Dim' }

function fixture(): string {
  return catalogDir({
    'caps/en.json': EN,
    'caps/it.json': { 'switch.on': 'Accendi', 'switch.off': 'Spegni', 'dim.label': 'Attenua' },
    'caps/sources/it.json': {
      'switch.on': sourceHash('Turn on'), // fresh
      'switch.off': sourceHash('Switch off'), // stale: the English moved on
      // dim.label: no sources entry
    },
    'vocab/en.json': {},
  })
}

describe('framework catalogs (Node loader)', () => {
  it('finds the types package catalog directory', () => {
    const dir = frameworkCatalogDir()
    expect(dir).not.toBeNull()
    expect(fs.existsSync(path.join(dir ?? '', 'caps', 'en.json'))).toBe(true)
  })

  it('serves a fresh translation, drops a stale one and one with no source entry', () => {
    const loaded = loadFrameworkCatalog('caps', 'it', fixture())
    expect(loaded.texts).toEqual({ 'switch.on': 'Accendi' })
    expect(loaded.dropped).toEqual([
      { key: 'switch.off', reason: 'stale' },
      { key: 'dim.label', reason: 'no-source' },
    ])
  })

  it('serves nothing for English (the phrase carries it) and for a missing namespace file', () => {
    const dir = fixture()
    expect(loadFrameworkCatalog('caps', 'en', dir).texts).toEqual({})
    expect(loadFrameworkCatalog('vocab', 'it', dir).texts).toEqual({})
  })

  it('builds a lookup that answers only the fresh entries of the two namespaces', () => {
    const lookup = frameworkCatalogLookup('it', fixture())
    expect(lookup('caps', 'switch.on')).toBe('Accendi')
    expect(lookup('caps', 'switch.off')).toBeUndefined()
    expect(lookup('caps', 'dim.label')).toBeUndefined()
    expect(lookup('server', 'switch.on')).toBeUndefined()
    expect(frameworkCatalogLookup('en', fixture())('caps', 'switch.on')).toBeUndefined()
  })
})
