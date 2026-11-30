/**
 * Codemod for the bulk label migration (D863): adds `labelKey` / `descriptionKey`
 * / `titleKey` next to the English `label` / `description` / `title` of every
 * settings-schema literal in the given files, and merges the English texts into
 * `<packageDir>/i18n/en.json`.
 *
 *   npx tsx scripts/i18n/add-label-keys.ts --ns reolink --pkg packages/addon-provider-reolink \
 *       src/creation-schema.ts src/email-push-schema.ts
 *
 * Paths after the flags are relative to `--pkg`. Then:
 *   1. translate the NEW keys it prints into `<pkg>/i18n/it.json` (same key set);
 *   2. run `npx tsx scripts/check-catalogs.ts` and format the touched files.
 *
 * What it recognises (string literals, `'a' + 'b'` and no-substitution templates only):
 *   - section   `{ id, title, description? }`          -> titleKey, descriptionKey
 *   - field     `{ key, label, description? }`         -> labelKey, descriptionKey
 *   - option    `{ value, label }` inside a field      -> labelKey
 * An `id` / `key` / `value` / text that is an identifier is resolved statically
 * (a `const` of the same file, a relative import, or an exported constant of
 * `packages/types/src`); one that cannot be resolved is reported as dynamic.
 * Objects carrying an `icon` (tab declarations) are skipped, and so are the rows
 * of a local table whose row type is written inline. An object that is a pure
 * field-name mapping (`{ key: 'key', label: 'label' }`: both values equal their
 * property name) is not a schema node either. Re-running is
 * idempotent: an object that already has the key is left alone. A dynamic label
 * (template with `${}`, a variable) is reported and left English; an empty text
 * gets no key.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as ts from 'typescript'
import { z } from 'zod'

const CATALOG = z.record(z.string(), z.string())

const ROOT = path.resolve(import.meta.dirname, '..', '..')

export interface KeyInsertion {
  readonly pos: number
  readonly text: string
}

export interface CodemodResult {
  readonly source: string
  readonly added: Readonly<Record<string, string>>
  readonly dynamic: readonly string[]
}

export type ConstResolver = (name: string) => string | null

function literalText(node: ts.Expression, resolve?: ConstResolver): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isParenthesizedExpression(node)) return literalText(node.expression, resolve)
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return literalText(node.expression, resolve)
  }
  if (ts.isIdentifier(node)) return resolve === undefined ? null : resolve(node.text)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = literalText(node.left, resolve)
    const right = literalText(node.right, resolve)
    return left !== null && right !== null ? left + right : null
  }
  return null
}

/** Top-level `const NAME = <literal> [as const]` of a parsed file. */
function topLevelConst(sf: ts.SourceFile, name: string): string | null {
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue
    for (const d of st.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer !== undefined) {
        return literalText(d.initializer)
      }
    }
  }
  return null
}

const TYPES_SRC = path.join(ROOT, 'packages', 'types', 'src')
const EXPORTED_CONST =
  /^export const (\w+)\s*=\s*(?:'([^'\n]*)'|"([^"\n]*)")(?:\s+as const)?\s*;?\s*$/gm
let typesIndex: ReadonlyMap<string, string | null> | null = null

/** Every `export const NAME = 'literal'` of packages/types/src; a name declared twice with two values is ambiguous (null). */
function typesConstIndex(): ReadonlyMap<string, string | null> {
  if (typesIndex !== null) return typesIndex
  const index = new Map<string, string | null>()
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name !== '__tests__' && e.name !== 'node_modules') walk(full)
      } else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) {
        for (const m of fs.readFileSync(full, 'utf8').matchAll(EXPORTED_CONST)) {
          const name = m[1]
          const value = m[2] ?? m[3] ?? ''
          if (name === undefined) continue
          index.set(name, index.has(name) && index.get(name) !== value ? null : value)
        }
      }
    }
  }
  if (fs.existsSync(TYPES_SRC)) walk(TYPES_SRC)
  typesIndex = index
  return index
}

function resolveRelative(from: string, spec: string): string | null {
  const base = path.resolve(path.dirname(from), spec)
  const stem = base.replace(/\.(m|c)?js$/, '')
  for (const c of [base, `${stem}.ts`, `${base}.ts`, path.join(base, 'index.ts')]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  return null
}

/** The constant `name` seen from `sf`: its own file, a relative import, or `@dominevo/types`. */
function makeResolver(sf: ts.SourceFile): ConstResolver {
  return (name) => {
    const own = topLevelConst(sf, name)
    if (own !== null) return own
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue
      const bindings = st.importClause?.namedBindings
      if (bindings === undefined || !ts.isNamedImports(bindings)) continue
      const el = bindings.elements.find((e) => e.name.text === name)
      if (el === undefined) continue
      const exported = (el.propertyName ?? el.name).text
      const spec = st.moduleSpecifier.text
      if (spec === '@dominevo/types') return typesConstIndex().get(exported) ?? null
      if (spec.startsWith('.')) {
        const file = resolveRelative(sf.fileName, spec)
        if (file === null) return null
        return topLevelConst(
          ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true),
          exported,
        )
      }
      return null
    }
    return null
  }
}

function propName(p: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(p)) return null
  return ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : null
}

function getProp(obj: ts.ObjectLiteralExpression, name: string): ts.PropertyAssignment | null {
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && propName(p) === name) return p
  }
  return null
}

function stringProp(
  obj: ts.ObjectLiteralExpression,
  name: string,
  resolve?: ConstResolver,
): string | null {
  const p = getProp(obj, name)
  return p === null ? null : literalText(p.initializer, resolve)
}

function declarationTag(name: string): string | null {
  const stripped = name.replace(/^(build|get|make|create)/, '').replace(/(FormSchema|Schema)$/, '')
  return stripped.length > 0 ? stripped.charAt(0).toLowerCase() + stripped.slice(1) : null
}

function classTag(node: ts.Node): string | null {
  if (!ts.isClassLike(node) || node.name === undefined) return null
  const stripped = node.name.text.replace(/Step$/, '')
  return stripped.length > 0 ? stripped.charAt(0).toLowerCase() + stripped.slice(1) : null
}

function enclosingTag(node: ts.Node, fallback: string): string {
  for (let cur: ts.Node | undefined = node; cur !== undefined; cur = cur.parent) {
    let name: string | undefined
    if (ts.isFunctionDeclaration(cur) && cur.name !== undefined) name = cur.name.text
    else if (ts.isVariableDeclaration(cur) && ts.isIdentifier(cur.name)) name = cur.name.text
    else if (ts.isMethodDeclaration(cur) && ts.isIdentifier(cur.name)) {
      // A method name alone (`getConfigSchema`) is shared by every class of a
      // file, so two classes declaring the same field key would write one key
      // with two English texts. The class is the first segment.
      const owner = classTag(cur.parent)
      const own = declarationTag(cur.name.text)
      return owner === null ? (own ?? fallback) : own === null ? owner : `${owner}.${own}`
    }
    if (name !== undefined) {
      if (/^[A-Z0-9_]+$/.test(name)) {
        const lowered = name.replace(/_?(CONFIG_)?SCHEMA$/, '').toLowerCase()
        return lowered.length > 0 ? lowered : fallback
      }
      return declarationTag(name) ?? fallback
    }
  }
  return fallback
}

/** `{ key: 'key', label: 'label' }`: values equal to their own property names, so the object maps field names. */
function isFieldNameMapping(obj: ts.ObjectLiteralExpression): boolean {
  return (
    getProp(obj, 'label') !== null &&
    getProp(obj, 'key') !== null &&
    stringProp(obj, 'label') === 'label' &&
    stringProp(obj, 'key') === 'key'
  )
}

const SEGMENT = /[^A-Za-z0-9_-]+/g
const seg = (s: string): string => s.replace(SEGMENT, '_')

/**
 * `keyPrefix` replaces the enclosing-declaration segment of every key (`--prefix`
 * on the CLI). Two files of one package that reuse a section id (`connection`)
 * would otherwise write one key with two English texts.
 */
export function addLabelKeys(
  fileName: string,
  source: string,
  ns: string,
  keyPrefix?: string,
): CodemodResult {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const fallback = path
    .basename(fileName)
    .replace(/\.tsx?$/, '')
    .replace(/-schema$/, '')
  const resolve = makeResolver(sf)
  const insertions: KeyInsertion[] = []
  const added: Record<string, string> = {}
  const dynamic: string[] = []

  const indentOf = (node: ts.Node): string => {
    const start = node.getStart(sf)
    const lineStart = source.lastIndexOf('\n', start - 1) + 1
    return /^\s*/.exec(source.slice(lineStart, start))?.[0] ?? ''
  }

  const emit = (
    obj: ts.ObjectLiteralExpression,
    textProp: string,
    keyProp: string,
    id: string,
  ): void => {
    const target = getProp(obj, textProp)
    if (target === null || getProp(obj, keyProp) !== null) return
    const text = literalText(target.initializer, resolve)
    if (text === null) {
      dynamic.push(
        `${fileName}:${sf.getLineAndCharacterOfPosition(target.getStart(sf)).line + 1} ${textProp}`,
      )
      return
    }
    // An empty label has nothing to translate, and an empty catalog text is refused.
    if (text.trim() === '') return
    const multiline =
      source.slice(target.getStart(sf), target.end).includes('\n') ||
      /\n/.test(source.slice(obj.getStart(sf), obj.end))
    const ref = `${ns}:${id}`
    const sep = multiline ? `,\n${indentOf(target)}` : ', '
    const lastPropEnd = target.end
    insertions.push({ pos: lastPropEnd, text: `${sep}${keyProp}: '${ref.replace(/'/g, "\\'")}'` })
    // One key, one English text: a second literal on the same key means the key
    // was derived from too little context, and the run stops rather than keep one.
    if (added[id] !== undefined && added[id] !== text) {
      throw new Error(`key collision in ${fileName}: ${id} would hold two English texts`)
    }
    added[id] = text
  }

  const visit = (node: ts.Node, trail: readonly string[]): void => {
    let next = trail
    // `mapOption: { value: 'id', label: 'name' }` names the FIELDS of an action's
    // result rows; its `label` is a key, not a text, so it is never translated.
    const isMapOption =
      ts.isObjectLiteralExpression(node) &&
      node.parent !== undefined &&
      ts.isPropertyAssignment(node.parent) &&
      propName(node.parent) === 'mapOption'
    // `const ROWS: ReadonlyArray<{ key: K; label: string }> = [...]` is a local
    // table with a hand-written row type, not a schema node: a key added to its
    // rows would not typecheck, and its texts reach a schema as a computed label.
    const isLocalTableRow =
      ts.isObjectLiteralExpression(node) &&
      node.parent !== undefined &&
      ts.isArrayLiteralExpression(node.parent) &&
      ts.isVariableDeclaration(node.parent.parent) &&
      node.parent.parent.type !== undefined &&
      /\{[^}]*\blabel\b/.test(node.parent.parent.type.getText(sf))
    // `openArgs: [{ key, label, offer }]` of a cap's vocabulary names an ARGUMENT of an
    // action: its label is a catalog phrase the generator keys (D1112), not schema text.
    const isVocabularyOpenArg =
      ts.isObjectLiteralExpression(node) &&
      node.parent !== undefined &&
      ts.isArrayLiteralExpression(node.parent) &&
      ts.isPropertyAssignment(node.parent.parent) &&
      propName(node.parent.parent) === 'openArgs'
    if (
      ts.isObjectLiteralExpression(node) &&
      getProp(node, 'icon') === null &&
      !isMapOption &&
      !isLocalTableRow &&
      !isVocabularyOpenArg
    ) {
      const tag = trail.length === 0 ? (keyPrefix ?? enclosingTag(node, fallback)) : null
      const base = trail.length === 0 && tag !== null ? [tag] : trail
      const id = stringProp(node, 'id', resolve)
      const key = stringProp(node, 'key', resolve)
      // An option `value` is data, never resolved: a `{ label, value: CONST }` row of a
      // status list is not an option and takes no key.
      const value = stringProp(node, 'value')
      if (isFieldNameMapping(node)) {
        next = base
      } else if (id !== null && getProp(node, 'title') !== null) {
        next = [...base, `s_${seg(id)}`]
        emit(node, 'title', 'titleKey', `${next.join('.')}.title`)
        emit(node, 'description', 'descriptionKey', `${next.join('.')}.description`)
      } else if (key !== null && getProp(node, 'label') !== null) {
        next = [...base, seg(key)]
        emit(node, 'label', 'labelKey', `${next.join('.')}.label`)
        emit(node, 'description', 'descriptionKey', `${next.join('.')}.description`)
      } else if (value !== null && getProp(node, 'label') !== null && trail.length > 0) {
        next = [...trail, `o_${seg(value)}`]
        emit(node, 'label', 'labelKey', `${next.join('.')}.label`)
      } else {
        next = base
      }
    }
    ts.forEachChild(node, (child) => visit(child, next))
  }
  visit(sf, [])

  let out = source
  for (const ins of [...insertions].sort((a, b) => b.pos - a.pos)) {
    out = out.slice(0, ins.pos) + ins.text + out.slice(ins.pos)
  }
  return { source: out, added, dynamic }
}

function readJson(file: string): Record<string, string> {
  try {
    return CATALOG.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch {
    return {}
  }
}

function main(): void {
  const args = process.argv.slice(2)
  const flag = (name: string): string => {
    const i = args.indexOf(name)
    const v = i >= 0 ? args[i + 1] : undefined
    if (v === undefined) throw new Error(`missing ${name}`)
    return v
  }
  const ns = flag('--ns')
  const prefix = args.includes('--prefix') ? flag('--prefix') : undefined
  const pkg = path.resolve(ROOT, flag('--pkg'))
  const files = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
  // `--catalog-dir` lands the keys in another catalog directory (the `server`
  // namespace lives in packages/system/src/i18n, not in an `i18n/` folder).
  const catalogDir = args.includes('--catalog-dir')
    ? path.resolve(ROOT, flag('--catalog-dir'))
    : path.join(pkg, 'i18n')
  const enFile = path.join(catalogDir, 'en.json')
  const itFile = path.join(catalogDir, 'it.json')
  const en = readJson(enFile)
  const it = readJson(itFile)
  const fresh: string[] = []
  for (const rel of files) {
    const file = path.join(pkg, rel)
    const result = addLabelKeys(file, fs.readFileSync(file, 'utf8'), ns, prefix)
    if (result.source !== fs.readFileSync(file, 'utf8')) fs.writeFileSync(file, result.source)
    for (const [id, text] of Object.entries(result.added)) {
      if (en[id] !== undefined && en[id] !== text) throw new Error(`key collision: ${id}`)
      if (en[id] === undefined) fresh.push(id)
      en[id] = text
    }
    for (const d of result.dynamic) console.log(`DYNAMIC (left English): ${d}`)
  }
  fs.mkdirSync(path.dirname(enFile), { recursive: true })
  fs.writeFileSync(enFile, JSON.stringify(en, null, 2) + '\n')
  if (!fs.existsSync(itFile)) fs.writeFileSync(itFile, '{}\n')
  const missing = Object.keys(en).filter((k) => it[k] === undefined)
  console.log(`new keys: ${fresh.length}; untranslated in it.json: ${missing.length}`)
  for (const k of missing) console.log(`  ${k} = ${JSON.stringify(en[k])}`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
