/**
 * Guard: the headless entry stays free of the DOM, styling and web-only
 * libraries, transitively — a React Native plugin bundles it as is.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ENTRY = resolve(dirname(fileURLToPath(import.meta.url)), '../index.ts')

const FORBIDDEN_MODULES: readonly RegExp[] = [
  /^react-dom(\/|$)/,
  /^lucide-react(\/|$)/,
  /^@radix-ui\//,
  /^tailwind/,
  /^@tailwindcss\//,
  /^class-variance-authority$/,
  /^clsx$/,
  /^tailwind-merge$/,
  /\.css$/,
]

const DOM_GLOBALS: readonly RegExp[] = [
  /\bdocument\./,
  /\bwindow\./,
  /\blocalStorage\b/,
  /\bnavigator\./,
  /\bHTMLElement\b/,
  /\bMouseEvent\b/,
]

const IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s[^'"`]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function specifiersOf(source: string): readonly string[] {
  const out: string[] = []
  for (const match of stripComments(source).matchAll(IMPORT_RE)) {
    const spec = match[1] ?? match[2] ?? match[3]
    if (spec !== undefined) out.push(spec)
  }
  return out
}

function resolveLocal(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec)
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(candidate) && /\.tsx?$/.test(candidate)) return candidate
  }
  return null
}

interface HeadlessViolation {
  readonly file: string
  readonly reason: string
}

function scanHeadlessGraph(entry: string): {
  readonly files: readonly string[]
  readonly violations: readonly HeadlessViolation[]
} {
  const seen = new Set<string>()
  const violations: HeadlessViolation[] = []
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.pop()
    if (file === undefined || seen.has(file)) continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    for (const spec of specifiersOf(source)) {
      if (spec.startsWith('.')) {
        if (spec.endsWith('.css')) {
          violations.push({ file, reason: `imports ${spec}` })
          continue
        }
        // A JSON file is data: it has no imports and no DOM to walk into.
        if (spec.endsWith('.json') && existsSync(resolve(dirname(file), spec))) continue
        const local = resolveLocal(file, spec)
        if (local === null) violations.push({ file, reason: `unresolved ${spec}` })
        else queue.push(local)
      } else if (FORBIDDEN_MODULES.some((re) => re.test(spec))) {
        violations.push({ file, reason: `imports ${spec}` })
      }
    }
    for (const re of DOM_GLOBALS) {
      if (re.test(stripComments(source))) violations.push({ file, reason: `uses ${re.source}` })
    }
  }
  return { files: [...seen], violations }
}

describe('headless entry is DOM-free', () => {
  const { files, violations } = scanHeadlessGraph(ENTRY)

  it('walks the real graph (not an empty one)', () => {
    const names = files.map((f) => f.slice(f.lastIndexOf('/src/') + 5))
    expect(names).toContain('headless/use-data-table.ts')
    expect(names).toContain('composites/table-sort.ts')
    expect(names).toContain('composites/data-table-filter.ts')
  })

  it('has no react-dom, css, tailwind, lucide, radix or DOM global in its graph', () => {
    expect(violations).toEqual([])
  })
})
