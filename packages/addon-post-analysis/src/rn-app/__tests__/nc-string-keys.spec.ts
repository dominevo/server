import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EN, IT } from '../i18n/index.js'

const ROOT = join(import.meta.dirname, '..')
const QUOTED_KEY = /'((?:app|v2\.nc|v2\.deviceValuePicker)\.[\w.-]+)'/g

/** Keys a call site resolves with its own `defaultValue`, so the catalogs need not carry them. */
const DEFAULTED_KEYS: ReadonlySet<string> = new Set(['v2.nc.rules.editor.loadMore'])

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '__tests__' || entry.name === 'i18n') return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourcesUnder(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

function quotedKeys(): string[] {
  const keys = new Set<string>()
  for (const file of sourcesUnder(ROOT)) {
    for (const match of readFileSync(file, 'utf8').matchAll(QUOTED_KEY)) {
      const key = match[1]
      if (key !== undefined && !DEFAULTED_KEYS.has(key)) keys.add(key)
    }
  }
  return [...keys].sort()
}

/** A key resolves as itself, or as BOTH plural forms (`translate` picks them by `count`). */
function resolves(strings: Readonly<Record<string, string>>, key: string): boolean {
  return key in strings || (`${key}_one` in strings && `${key}_other` in strings)
}

describe('every quoted catalog key in the app exists in both catalogs', () => {
  const all = [...Object.keys(EN.strings), ...Object.keys(IT.strings)]
  // A literal that is only the prefix of catalog keys is a template family (`app.rules.kind.` + x).
  const keys = quotedKeys().filter((key) => !all.some((known) => known.startsWith(`${key}.`)))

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
