/**
 * The selector core is bundled by a React Native plugin as is: no DOM, no
 * react-dom, no styling. Only `react`, sibling files and the shared search of
 * `@dominevo/types` (DOM-free, and in those bundles already) may be imported.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const CORE = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ALLOWED_BARE = new Set(['react', '@dominevo/types'])
const DOM_GLOBALS = [
  /\bdocument\./,
  /\bwindow\./,
  /\blocalStorage\b/,
  /\bnavigator\./,
  /\bHTMLElement\b/,
  /\bMouseEvent\b/,
  /\bKeyboardEvent\b/,
]
const IMPORT_RE = /(?:import|export)\s[^'"`;]*?from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]/g

function strip(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

const files = readdirSync(CORE).filter((f) => f.endsWith('.ts'))

describe('selector core is DOM-free', () => {
  it('has the files the plan names', () => {
    expect(files.sort()).toEqual(
      [
        'index.ts',
        'selector-a11y.ts',
        'selector-date.ts',
        'selector-keyboard.ts',
        'selector-model.ts',
        'selector-presentation.ts',
        'selector-types.ts',
        'use-selector.ts',
      ].sort(),
    )
  })

  for (const file of files) {
    it(`${file} imports only react, the shared types and relative modules, and touches no DOM global`, () => {
      const source = strip(readFileSync(resolve(CORE, file), 'utf8'))
      const specs = [...source.matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2] ?? '')
      for (const spec of specs) {
        const relative = spec.startsWith('.')
        expect(relative || ALLOWED_BARE.has(spec), `${file} imports ${spec}`).toBe(true)
        expect(spec).not.toMatch(/react-dom|\.css$|lucide|radix|tailwind/)
      }
      for (const re of DOM_GLOBALS) expect(source, `${file} ${re}`).not.toMatch(re)
    })
  }
})
