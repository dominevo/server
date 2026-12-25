/**
 * The judge behind `scripts/check-catalogs.ts`: what is wrong with the hub-side
 * translation catalogs (D863, D1111), as pure functions over what the guard
 * read from disk, so a spec can plant one violation of each kind.
 */
import ts from 'typescript'
import { z } from 'zod'
import { sourceHash } from '../../../packages/types/src/i18n/source-hash.ts'

const FlatCatalogSchema = z.record(z.string().min(1), z.string())

export type FlatCatalog = z.infer<typeof FlatCatalogSchema>

/** One package's catalog directory, as read from disk. */
export interface CatalogPackage {
  /** Repo-relative package directory, e.g. `packages/addon-notifiers`. */
  readonly pkg: string
  readonly namespace: string
  /** Repo-relative catalog directory. */
  readonly dir: string
  /** Whether the directory is inside what the package publishes. */
  readonly published: boolean
  /** Parsed JSON per language file found, before any validation. */
  readonly files: ReadonlyMap<string, unknown>
  /**
   * Ids of the `dominevo.addons[]` entries the package declares. Their
   * `manifest.<id>.name` / `.description` keys are read by the hub from the
   * manifest (the key is derived, never written in source), so they are used.
   */
  readonly addonIds?: readonly string[]
  /**
   * A framework namespace (`caps`, `vocab`; D1112) also records, per translated
   * language, the hash of the English each key was translated from
   * (`<dir>/sources/<lang>.json`). Absent for every other namespace.
   */
  readonly sources?: ReadonlyMap<string, unknown>
}

export interface CatalogSource {
  readonly rel: string
  readonly source: string
}

export type CatalogProblemKind =
  | 'not-flat'
  | 'missing-language'
  | 'missing-key'
  | 'extra-key'
  | 'placeholder-mismatch'
  | 'empty-value'
  | 'unknown-reference'
  | 'text-differs'
  | 'unknown-error-code'
  | 'not-published'
  | 'namespace-collision'
  | 'reserved-namespace'
  | 'missing-source'
  | 'stale-source'
  | 'orphan-source'

export interface CatalogProblem {
  readonly kind: CatalogProblemKind
  readonly where: string
  readonly detail: string
}

export interface CatalogCheckInput {
  readonly packages: readonly CatalogPackage[]
  readonly sources: readonly CatalogSource[]
  /** Every shipped locale, the base language first. */
  readonly locales: readonly string[]
  /** The namespace `userError` codes resolve in. */
  readonly errorNamespace: string
  /** Namespaces only the framework may hold, with the package that holds each. */
  readonly reservedNamespaces: ReadonlyMap<string, string | null>
}

interface ParsedPackage {
  readonly pkg: CatalogPackage
  readonly catalogs: ReadonlyMap<string, FlatCatalog>
}

const REFERENCE =
  /\b(?:labelKey|descriptionKey|titleKey|contentKey|messageKey):\s*['"]([^'":\s]+):([^'"\s]+)['"]/g
const ERROR_CODE =
  /\b(?:userError|trpcUserError)\(\s*(?:'[A-Z_]+',\s*)?'([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+)'/g

export function placeholdersOf(text: string): readonly string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').toSorted()
}

function parsePackages(
  packages: readonly CatalogPackage[],
  problems: CatalogProblem[],
): readonly ParsedPackage[] {
  return packages.map((pkg) => {
    const catalogs = new Map<string, FlatCatalog>()
    for (const [lang, raw] of pkg.files) {
      const parsed = FlatCatalogSchema.safeParse(raw)
      if (parsed.success) catalogs.set(lang, parsed.data)
      else {
        problems.push({
          kind: 'not-flat',
          where: `${pkg.dir}/${lang}.json`,
          detail: 'a catalog is a flat map of key to text',
        })
      }
    }
    return { pkg, catalogs }
  })
}

function checkParity(
  { pkg, catalogs }: ParsedPackage,
  locales: readonly string[],
  problems: CatalogProblem[],
): void {
  const [base, ...others] = locales
  if (base === undefined) return
  const en = catalogs.get(base)
  if (en === undefined) {
    if (!pkg.files.has(base)) {
      problems.push({
        kind: 'missing-language',
        where: pkg.dir,
        detail: `${base}.json is the mandatory base`,
      })
    }
    return
  }
  for (const [key, text] of Object.entries(en)) {
    if (text.trim() === '') {
      problems.push({ kind: 'empty-value', where: `${pkg.dir}/${base}.json`, detail: key })
    }
  }
  for (const lang of others) {
    const other = catalogs.get(lang)
    const where = `${pkg.dir}/${lang}.json`
    if (other === undefined) {
      if (!pkg.files.has(lang)) {
        problems.push({ kind: 'missing-language', where: pkg.dir, detail: `${lang}.json` })
      }
      continue
    }
    for (const [key, text] of Object.entries(en)) {
      const translated = other[key]
      if (translated === undefined) {
        problems.push({ kind: 'missing-key', where, detail: key })
        continue
      }
      if (translated.trim() === '') problems.push({ kind: 'empty-value', where, detail: key })
      const want = placeholdersOf(text).join(',')
      const got = placeholdersOf(translated).join(',')
      if (want !== got) {
        problems.push({
          kind: 'placeholder-mismatch',
          where,
          detail: `${key}: {${got}} instead of {${want}}`,
        })
      }
    }
    for (const key of Object.keys(other)) {
      if (en[key] === undefined) problems.push({ kind: 'extra-key', where, detail: key })
    }
  }
}

/**
 * A framework namespace's translations are fresh (D1112): every translated key
 * records the hash of the English it was made from, that hash is the hash of the
 * English now, and no sources entry outlives its key. A key the English file
 * lost is already `extra-key`; a missing key is already `missing-key`.
 */
function checkSources(
  { pkg, catalogs }: ParsedPackage,
  locales: readonly string[],
  problems: CatalogProblem[],
): void {
  if (pkg.sources === undefined) return
  const [base, ...others] = locales
  const en = base === undefined ? undefined : catalogs.get(base)
  if (en === undefined) return
  for (const lang of others) {
    const where = `${pkg.dir}/sources/${lang}.json`
    const raw = pkg.sources.get(lang)
    const parsed = raw === undefined ? undefined : FlatCatalogSchema.safeParse(raw)
    if (parsed !== undefined && !parsed.success) {
      problems.push({
        kind: 'not-flat',
        where,
        detail: 'a sources file is a flat map of key to hash',
      })
      continue
    }
    const recorded: FlatCatalog = parsed?.data ?? {}
    const translated = catalogs.get(lang) ?? {}
    for (const key of Object.keys(translated)) {
      const english = en[key]
      if (english === undefined) continue // `extra-key` already names it
      const hash = recorded[key]
      if (hash === undefined) {
        problems.push({ kind: 'missing-source', where, detail: key })
      } else if (hash !== sourceHash(english)) {
        problems.push({ kind: 'stale-source', where, detail: key })
      }
    }
    for (const key of Object.keys(recorded)) {
      if (translated[key] === undefined && en[key] === undefined) {
        problems.push({ kind: 'orphan-source', where, detail: key })
      }
    }
  }
}

function checkNamespaces(input: CatalogCheckInput, problems: CatalogProblem[]): void {
  const holders = new Map<string, string>()
  for (const pkg of input.packages) {
    const held = holders.get(pkg.namespace)
    if (held !== undefined) {
      problems.push({
        kind: 'namespace-collision',
        where: pkg.pkg,
        detail: `namespace "${pkg.namespace}" is already held by ${held}`,
      })
      continue
    }
    holders.set(pkg.namespace, pkg.pkg)
    if (input.reservedNamespaces.has(pkg.namespace)) {
      const owner = input.reservedNamespaces.get(pkg.namespace) ?? null
      if (owner !== pkg.pkg) {
        problems.push({
          kind: 'reserved-namespace',
          where: pkg.pkg,
          detail: `namespace "${pkg.namespace}" is reserved for the framework`,
        })
      }
    }
    if (!pkg.published) {
      problems.push({
        kind: 'not-published',
        where: pkg.pkg,
        detail: `${pkg.dir} is not covered by the package's "files"`,
      })
    }
  }
}

function checkReferences(
  input: CatalogCheckInput,
  parsed: readonly ParsedPackage[],
  problems: CatalogProblem[],
): void {
  const base = input.locales[0]
  if (base === undefined) return
  const byNamespace = new Map<string, FlatCatalog>()
  for (const p of parsed) {
    const en = p.catalogs.get(base)
    if (en !== undefined && !byNamespace.has(p.pkg.namespace)) byNamespace.set(p.pkg.namespace, en)
  }
  const errors = byNamespace.get(input.errorNamespace) ?? {}
  for (const { rel, source } of input.sources) {
    for (const m of source.matchAll(REFERENCE)) {
      const ns = m[1] ?? ''
      const key = m[2] ?? ''
      if (byNamespace.get(ns)?.[key] === undefined) {
        problems.push({ kind: 'unknown-reference', where: rel, detail: `${ns}:${key}` })
      }
    }
    for (const m of source.matchAll(ERROR_CODE)) {
      const code = m[1] ?? ''
      if (errors[code] === undefined) {
        problems.push({ kind: 'unknown-error-code', where: rel, detail: code })
      }
    }
  }
}

const TEXT_OF_KEY: ReadonlyMap<string, string> = new Map([
  ['labelKey', 'label'],
  ['descriptionKey', 'description'],
  ['titleKey', 'title'],
  ['contentKey', 'content'],
  ['messageKey', 'message'],
])

function literalOf(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isParenthesizedExpression(node)) return literalOf(node.expression)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = literalOf(node.left)
    const right = literalOf(node.right)
    return left !== null && right !== null ? left + right : null
  }
  return null
}

function literalProps(obj: ts.ObjectLiteralExpression): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const p of obj.properties) {
    if (!ts.isPropertyAssignment(p)) continue
    if (!ts.isIdentifier(p.name) && !ts.isStringLiteral(p.name)) continue
    const text = literalOf(p.initializer)
    if (text !== null) out.set(p.name.text, text)
  }
  return out
}

/**
 * The English literal beside a key IS the catalog's English text. A key derived
 * from too little context (two steps both declaring `enabledClasses`) carries
 * two different literals, and the catalog can hold only one of them: every other
 * site would be shown, and translated as, a text it never wrote.
 */
function checkTexts(
  input: CatalogCheckInput,
  parsed: readonly ParsedPackage[],
  problems: CatalogProblem[],
): void {
  const base = input.locales[0]
  if (base === undefined) return
  const byNamespace = new Map<string, FlatCatalog>()
  for (const p of parsed) {
    const en = p.catalogs.get(base)
    if (en !== undefined && !byNamespace.has(p.pkg.namespace)) byNamespace.set(p.pkg.namespace, en)
  }
  for (const { rel, source } of input.sources) {
    if (!/\b(?:label|description|title|content|message)Key\b/.test(source)) continue
    const sf = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        const props = literalProps(node)
        for (const [keyProp, textProp] of TEXT_OF_KEY) {
          const ref = props.get(keyProp)
          const text = props.get(textProp)
          if (ref === undefined || text === undefined) continue
          const cut = ref.indexOf(':')
          if (cut < 0) continue
          const catalogued = byNamespace.get(ref.slice(0, cut))?.[ref.slice(cut + 1)]
          // An empty catalog text is already reported as `empty-value`.
          if (catalogued !== undefined && catalogued.trim() !== '' && catalogued !== text) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
            problems.push({
              kind: 'text-differs',
              where: `${rel}:${line}`,
              detail: `${ref}: the source says ${JSON.stringify(text)}, the catalog ${JSON.stringify(catalogued)}`,
            })
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
}

/** Everything that is wrong, in a stable order. An empty list is the pass. */
export function checkCatalogs(input: CatalogCheckInput): readonly CatalogProblem[] {
  const problems: CatalogProblem[] = []
  const parsed = parsePackages(input.packages, problems)
  checkNamespaces(input, problems)
  for (const p of parsed) checkParity(p, input.locales, problems)
  for (const p of parsed) checkSources(p, input.locales, problems)
  checkReferences(input, parsed, problems)
  checkTexts(input, parsed, problems)
  return problems
}

export interface UnusedKey {
  readonly namespace: string
  readonly key: string
}

/**
 * Keys of the base catalogs that no source file names: neither as `ns:key`
 * nor, in the error namespace, as a quoted code. A key assembled at runtime is
 * reported too, which is why the guard pins this count instead of refusing it.
 */
export function findUnusedKeys(input: CatalogCheckInput): readonly UnusedKey[] {
  const base = input.locales[0]
  if (base === undefined) return []
  const corpus = input.sources.map((s) => s.source).join('\n')
  const unused: UnusedKey[] = []
  for (const pkg of input.packages) {
    // A framework key is named by the generated vocabulary, not by a source scan.
    if (pkg.sources !== undefined) continue
    const parsed = FlatCatalogSchema.safeParse(pkg.files.get(base))
    if (!parsed.success) continue
    const manifestKeys = new Set(
      (pkg.addonIds ?? []).flatMap((id) => [`manifest.${id}.name`, `manifest.${id}.description`]),
    )
    for (const key of Object.keys(parsed.data)) {
      if (manifestKeys.has(key)) continue
      if (corpus.includes(`${pkg.namespace}:${key}`)) continue
      if (pkg.namespace === input.errorNamespace && corpus.includes(`'${key}'`)) continue
      unused.push({ namespace: pkg.namespace, key })
    }
  }
  return unused
}
