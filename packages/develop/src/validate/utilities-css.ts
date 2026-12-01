import * as fs from 'node:fs'
import * as path from 'node:path'
import { asRecord, readJsonFile } from '../workspace.js'
import type { ValidationFinding } from '../types.js'

/**
 * A page from a standalone repository declares `utilitiesCss`: a Tailwind
 * utilities-only stylesheet the admin UI injects next to the host's own
 * (D1116). It must carry utilities and nothing that restyles the host: no
 * preflight, no `@theme`, no `@custom-variant`, no token declaration on
 * `:root`, no `@property` other than Tailwind's own `--tw-*` plumbing.
 */

/** Remove the block that opens at `start` (the index of its `{`), returning the rest. */
function removeBlock(css: string, headStart: number): string {
  const open = css.indexOf('{', headStart)
  if (open < 0) return css.slice(0, headStart)
  let depth = 0
  for (let i = open; i < css.length; i += 1) {
    const ch = css[i]
    if (ch === '{') depth += 1
    if (ch === '}') {
      depth -= 1
      if (depth === 0) return css.slice(0, headStart) + css.slice(i + 1)
    }
  }
  return css.slice(0, headStart)
}

/** Tailwind's own `--tw-*` plumbing: `@layer properties { … }` and `@property --tw-* { … }`. */
function withoutTailwindPlumbing(css: string): string {
  let out = css
  for (const head of [/@layer\s+properties\s*\{/, /@property\s+--tw-[\w-]+\s*\{/]) {
    for (let match = head.exec(out); match !== null; match = head.exec(out)) {
      out = removeBlock(out, match.index)
    }
  }
  return out
}

const BEFORE_SELECTOR = String.raw`(?:^|[}\s;,{])`

/** What a utilities-only stylesheet must not contain; empty ⇒ clean. */
export function utilitiesCssViolations(css: string): readonly string[] {
  const body = withoutTailwindPlumbing(css.replace(/\/\*[\s\S]*?\*\//g, ''))
  const violations: string[] = []
  const rules: readonly (readonly [RegExp, string])[] = [
    [
      new RegExp(`${BEFORE_SELECTOR}\\*\\s*,\\s*::?(?:before|after|backdrop)`),
      'preflight reset (`*, ::before …`)',
    ],
    [new RegExp(`${BEFORE_SELECTOR}(?:html|body)\\s*[,{]`), 'preflight reset (`html` / `body`)'],
    [new RegExp(`${BEFORE_SELECTOR}(?::root|:host)\\s*[,{]`), '`:root` / `:host` declaration'],
    [/@property\s/, '`@property` declaration'],
    [/@theme\b/, '`@theme` block'],
    [/@custom-variant\b/, '`@custom-variant`'],
  ]
  for (const [pattern, label] of rules) {
    if (pattern.test(body)) violations.push(label)
  }
  return violations
}

/**
 * For each page of the package that declares `utilitiesCss`: the file must
 * exist after the build and carry utilities only.
 */
export function checkUtilitiesCss(pkgDir: string, pkgName: string): readonly ValidationFinding[] {
  const pkgFile = path.join(pkgDir, 'package.json')
  const dominevo = asRecord(readJsonFile(pkgFile)?.['dominevo'])
  const addons = dominevo?.['addons']
  if (!Array.isArray(addons)) return []

  const findings: ValidationFinding[] = []
  for (const rawAddon of addons) {
    const pages = asRecord(rawAddon)?.['pages']
    if (!Array.isArray(pages)) continue
    for (const rawPage of pages) {
      const page = asRecord(rawPage)
      const declared = page?.['utilitiesCss']
      if (page === null || declared === undefined) continue
      const pageId = typeof page['id'] === 'string' ? page['id'] : '(unnamed)'
      const where = `${pkgName} → page ${pageId}`
      if (typeof declared !== 'string' || !declared.replaceAll('\\', '/').startsWith('dist/')) {
        findings.push({
          level: 'error',
          code: 'utilities-css-path',
          message: `${where}: utilitiesCss must be a path under dist/ (the host serves dist/)`,
          path: pkgFile,
        })
        continue
      }
      const file = path.join(pkgDir, declared)
      if (!fs.existsSync(file)) {
        findings.push({
          level: 'error',
          code: 'utilities-css-missing',
          message: `${where}: ${declared} does not exist — build the package first`,
          path: file,
        })
        continue
      }
      for (const violation of utilitiesCssViolations(fs.readFileSync(file, 'utf8'))) {
        findings.push({
          level: 'error',
          code: 'utilities-css-not-utilities-only',
          message: `${where}: ${declared} contains a ${violation}; the host's own theme and reset must stay the only ones`,
          path: file,
        })
      }
    }
  }
  return findings
}

/**
 * A page of a standalone repository (outside the workspace the admin-ui build
 * scans) must declare `utilitiesCss`: without it the page renders unstyled
 * (planning#832, D1116).
 */
export function checkUtilitiesCssDeclared(
  pkgDir: string,
  pkgName: string,
): readonly ValidationFinding[] {
  const pkgFile = path.join(pkgDir, 'package.json')
  const dominevo = asRecord(readJsonFile(pkgFile)?.['dominevo'])
  const addons = dominevo?.['addons']
  if (!Array.isArray(addons)) return []

  const findings: ValidationFinding[] = []
  for (const rawAddon of addons) {
    const pages = asRecord(rawAddon)?.['pages']
    if (!Array.isArray(pages)) continue
    for (const rawPage of pages) {
      const page = asRecord(rawPage)
      if (page === null || page['utilitiesCss'] !== undefined) continue
      const pageId = typeof page['id'] === 'string' ? page['id'] : '(unnamed)'
      findings.push({
        level: 'error',
        code: 'utilities-css-undeclared',
        message: `${pkgName} → page ${pageId}: a page of a standalone repository must declare utilitiesCss (the admin-ui build cannot scan it)`,
        path: pkgFile,
      })
    }
  }
  return findings
}
