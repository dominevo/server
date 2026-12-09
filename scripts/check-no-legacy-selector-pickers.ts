#!/usr/bin/env tsx
/**
 * The selector families stay unified (planning#1006 P8).
 *
 * Device value, event and command are three families of ONE column-shell pattern
 * (`DeviceValueField`, `EventField`, `CommandField`). The pickers they replaced are deleted;
 * this guard refuses a new import of one, so a page cannot grow a look-alike next to them.
 *
 * Refused (as an import of the module or of the name):
 *  - `DeviceActionPicker` (the library's old device -> action dialog),
 *  - `ActionPicker` (the admin's old command picker; it is `CommandPicker` now),
 *  - `source-selector-columns` / `source-selector-steps` (the old action columns and steps).
 *
 * Textual: `.ts` / `.tsx` under `packages/<pkg>/src` are read, not run. Specs, `__tests__`,
 * `dist` and generated code are skipped.
 *
 * Usage: npx tsx scripts/check-no-legacy-selector-pickers.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** `import … from 'x'` and `export … from 'x'` (names, module). */
const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?([^;'"]*?)\s+from\s+['"]([^'"]+)['"]/g
/** `import('x')` and `import 'x'`: only the module. */
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g
const LEGACY_MODULE_RE =
  /(?:^|\/)(?:DeviceActionPicker|ActionPicker|source-selector-columns|source-selector-steps)$/
const LEGACY_NAME_RE = /\b(?:DeviceActionPicker|ActionPicker)\b/

export interface SourceFile {
  /** Repo-relative, forward slashes. */
  readonly path: string
  readonly text: string
}

export interface Violation {
  readonly where: string
  readonly message: string
}

const LEGACY_MESSAGE = (from: string): string =>
  `imports a deleted picker ("${from}"): pick a command through CommandPicker / CommandField, a value through DeviceValueField, an event through EventField`

export function findViolations(sources: readonly SourceFile[]): Violation[] {
  const out: Violation[] = []
  for (const source of sources) {
    for (const m of source.text.matchAll(DYNAMIC_IMPORT_RE)) {
      const from = m[1] ?? ''
      if (LEGACY_MODULE_RE.test(from)) {
        out.push({ where: source.path, message: LEGACY_MESSAGE(from) })
      }
    }
    for (const m of source.text.matchAll(IMPORT_RE)) {
      const names = m[1] ?? ''
      const from = m[2] ?? ''
      if (LEGACY_MODULE_RE.test(from) || LEGACY_NAME_RE.test(names)) {
        out.push({ where: source.path, message: LEGACY_MESSAGE(from) })
      }
    }
  }
  return out
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (
      name === 'node_modules' ||
      name === 'dist' ||
      name === '__tests__' ||
      name === 'generated'
    ) {
      continue
    }
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (
      (name.endsWith('.ts') || name.endsWith('.tsx')) &&
      !name.endsWith('.d.ts') &&
      !name.endsWith('.spec.ts') &&
      !name.endsWith('.spec.tsx')
    ) {
      out.push(full)
    }
  }
}

function main(): number {
  const files: string[] = []
  const packagesDir = path.join(ROOT, 'packages')
  for (const pkg of readdirSync(packagesDir)) {
    const src = path.join(packagesDir, pkg, 'src')
    try {
      if (statSync(src).isDirectory()) walk(src, files)
    } catch {
      // a package without a src directory has nothing to read
    }
  }
  const sources: SourceFile[] = files.map((file) => ({
    path: path.relative(ROOT, file).split(path.sep).join('/'),
    text: readFileSync(file, 'utf8'),
  }))
  const violations = findViolations(sources)
  for (const v of violations)
    console.error(`check-no-legacy-selector-pickers: ${v.where}: ${v.message}`)
  if (violations.length === 0) console.log('check-no-legacy-selector-pickers: OK')
  return violations.length === 0 ? 0 : 1
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(main())
}
