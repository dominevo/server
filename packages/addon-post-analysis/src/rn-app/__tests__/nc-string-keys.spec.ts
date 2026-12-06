import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EN, IT } from '../i18n/index.js'

const ROOT = join(import.meta.dirname, '..')
const STATIC_KEY = /\bt\(\s*'((?:app|v2\.nc)\.[^']+)'/g

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '__tests__' || entry.name === 'i18n') return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourcesUnder(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

function staticKeys(): string[] {
  const keys = new Set<string>()
  for (const file of sourcesUnder(ROOT)) {
    for (const match of readFileSync(file, 'utf8').matchAll(STATIC_KEY)) {
      const key = match[1]
      if (key === undefined) continue
      // A call that carries its own `defaultValue` does not need a catalog entry.
      const rest = (match.input ?? '').slice((match.index ?? 0) + match[0].length)
      const args = rest.slice(0, rest.search(/\)\s*[}:?,;)]|\)\s*$/m) + 1 || 160)
      if (!args.includes('defaultValue')) keys.add(key)
    }
  }
  return [...keys].sort()
}

/** A key resolves as itself, or as BOTH plural forms (`translate` picks them by `count`). */
function resolves(strings: Readonly<Record<string, string>>, key: string): boolean {
  return key in strings || (`${key}_one` in strings && `${key}_other` in strings)
}

describe('every static key the app asks for exists in both catalogs', () => {
  const keys = staticKeys()

  it('finds the keys (the scan is not empty)', () => {
    expect(keys.length).toBeGreaterThan(100)
  })

  it('resolves in English and Italian', () => {
    const missing = keys.flatMap((key) => [
      ...(resolves(EN.strings, key) ? [] : [`en ${key}`]),
      ...(resolves(IT.strings, key) ? [] : [`it ${key}`]),
    ])
    expect(missing).toEqual([])
  })
})
