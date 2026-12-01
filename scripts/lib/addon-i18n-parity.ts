/**
 * The addon i18n promises the type system cannot keep (planning#842), as pure
 * functions over a catalog directory and a source directory:
 *  - en and it carry the same keys, placeholders and inline tags, none empty;
 *  - a plural base has its `_other` form;
 *  - every key a component spells out as a literal exists in en.
 * `scripts/__tests__/addon-i18n-parity.spec.ts` runs them over every workspace
 * addon; `addon:gate` runs them over an addon in its own repository.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

interface Tree {
  readonly [key: string]: string | Tree
}

function isTree(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix === '' ? key : `${prefix}.${key}`
    if (typeof value === 'string') out.set(full, value)
    else for (const [k, v] of flatten(value, full)) out.set(k, v)
  }
  return out
}

export function readCatalog(file: string): Map<string, string> {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!isTree(parsed)) throw new Error(`${file} is not a JSON object`)
  return flatten(parsed)
}

function tokens(message: string, pattern: RegExp): string[] {
  return [...message.matchAll(pattern)].map((m) => m[0]).toSorted()
}

const PLACEHOLDERS = /\{\{\s*[\w.]+\s*\}\}/g
const TAGS = /<\/?[A-Za-z][\w-]*\s*\/?>/g
export const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/
/** Literal keys passed to `t('…')` / `i18nKey="…"`. */
const LITERAL_KEY = /(?:\bt\(\s*|i18nKey=\{?\s*)(['"`])([A-Za-z][\w.]*)\1/g

export interface ParityProblems {
  /** Keys present in one language only. */
  readonly keys: readonly string[]
  /** Placeholder / tag drift and empty messages. */
  readonly drift: readonly string[]
  /** Plural bases with no `_other`. */
  readonly plural: readonly string[]
  /** `file: key` a component spells out that en does not define. */
  readonly unknown: readonly string[]
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist' && entry.name !== '__tests__') {
        sourceFiles(full, out)
      }
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(spec|test)\./.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

export function parityProblems(i18nDir: string, srcDir: string): ParityProblems {
  const en = readCatalog(path.join(i18nDir, 'en.json'))
  const itFile = path.join(i18nDir, 'it.json')
  const it = fs.existsSync(itFile) ? readCatalog(itFile) : new Map<string, string>()
  const keys: string[] = []
  for (const k of en.keys()) if (!it.has(k)) keys.push(`${k}: missing in it`)
  for (const k of it.keys()) if (!en.has(k)) keys.push(`${k}: missing in en`)
  const drift: string[] = []
  for (const [key, message] of en) {
    const other = it.get(key)
    if (other === undefined) continue
    if (tokens(message, PLACEHOLDERS).join() !== tokens(other, PLACEHOLDERS).join()) {
      drift.push(`${key}: placeholders`)
    }
    if (tokens(message, TAGS).join() !== tokens(other, TAGS).join()) drift.push(`${key}: tags`)
    if (other.trim() === '' || message.trim() === '') drift.push(`${key}: empty`)
  }
  const bases = new Set<string>()
  for (const key of en.keys()) {
    if (PLURAL_SUFFIX.test(key)) bases.add(key.replace(PLURAL_SUFFIX, ''))
  }
  const plural = [...bases].filter((base) => !en.has(`${base}_other`))
  const known = new Set<string>()
  for (const key of en.keys()) known.add(key.replace(PLURAL_SUFFIX, ''))
  const unknown: string[] = []
  for (const file of sourceFiles(srcDir)) {
    const text = fs.readFileSync(file, 'utf8')
    if (!/from ['"][./]+(?:[\w-]+\/)*i18n(?:\/index)?['"]/.test(text)) continue
    for (const match of text.matchAll(LITERAL_KEY)) {
      const key = match[2] ?? ''
      if (!known.has(key)) unknown.push(`${path.relative(srcDir, file)}: ${key}`)
    }
  }
  return { keys, drift, plural, unknown }
}
