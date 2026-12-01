#!/usr/bin/env tsx
/**
 * The set of languages is declared in ONE place: `packages/types/src/i18n/locales.ts`.
 *
 * It used to be declared 34 times (`'en' | 'it'`, `['en', 'it']`,
 * `z.enum(['en', 'it'])`, `interface { en: string; it: string }`), so a third
 * language was a 34-file change, and a list that was missed kept answering in
 * two languages with no error. Every one of them is now `Locale`,
 * `LocaleSchema` or `SUPPORTED_LOCALES` imported from the registry (D1111).
 *
 * Refused, in code (comments are not judged):
 *
 *  - `union`: a type that spells the languages, `'en' | 'it'`;
 *  - `list`:  an array that spells them, `['en', 'it']`, a `z.enum` of it included;
 *  - `shape`: an object type whose members are `en: string` then `it: string`.
 *             Those are the inline bilingual dictionaries; they are pinned per
 *             file in `scripts/i18n/baselines/check-locale-registry.json` and
 *             leave as their texts move into catalogs. The pin only shrinks.
 *  - `table`: an object LITERAL that names at least two registry locales as
 *             properties (`{ en: …, it: … }`, in any order, with quoted or
 *             computed or shorthand names, any value). Found by walking the
 *             syntax tree, not by a pattern, so a value's length, a `;` or a
 *             `${}` in it cannot hide one. A `z.` schema value is a wire shape
 *             and is skipped, and so is a type position (not a literal).
 *
 *  - `choice`: a two-language choice written as CODE instead of a table: a ternary,
 *             an `if` or a `switch` on a locale literal that yields string literals
 *             (`lang === 'it' ? 'Ciao' : 'Hello'`), or `Object.fromEntries` /
 *             `new Map` over `[['en', ...], ['it', ...]]` pairs. A branch on a locale
 *             for a non-text reason (a BCP-47 tag, a number format, a rule) is not
 *             a text and is not counted. Pinned per file like `shape`; it leaves as
 *             its texts move into catalogs, and the pin only shrinks.
 *
 * Scope: `packages/<pkg>/src`, `server/backend/src` and `scripts`, without
 * specs, fixtures and generated code. The viewer app is a separate repository
 * with its own checks.
 *
 *   npx tsx scripts/check-locale-registry.ts            # judge the tree
 *   npx tsx scripts/check-locale-registry.ts --update   # lower the pin after a migration
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { SUPPORTED_LOCALES } from '../packages/types/src/i18n/locales.ts'
import { countByBucket, runRatchetGuard } from './i18n/lib/ratchet.ts'
import { walkSources } from './lib/walk-sources.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The registry itself. */
const REGISTRY = 'packages/types/src/i18n/locales.ts'

export type LocaleDeclarationKind = 'union' | 'list' | 'shape' | 'table' | 'choice'

export interface LocaleDeclarationFinding {
  readonly file: string
  readonly line: number
  readonly kind: LocaleDeclarationKind
}

export interface LocaleRegistryInput {
  readonly rel: string
  /** Source with comments blanked (`SourceFile.code`). */
  readonly code: string
}

interface LocalePattern {
  readonly kind: LocaleDeclarationKind
  readonly re: RegExp
}

const Q = `['"]`
const PATTERNS: readonly LocalePattern[] = [
  {
    kind: 'union',
    re: new RegExp(`${Q}en${Q}\\s*\\|\\s*${Q}it${Q}|${Q}it${Q}\\s*\\|\\s*${Q}en${Q}`, 'g'),
  },
  {
    kind: 'list',
    re: new RegExp(
      `\\[\\s*${Q}en${Q}\\s*,\\s*${Q}it${Q}\\s*,?\\s*\\]|\\[\\s*${Q}it${Q}\\s*,\\s*${Q}en${Q}\\s*,?\\s*\\]`,
      'g',
    ),
  },
  {
    kind: 'shape',
    re: /\b(?:readonly\s+)?en\??:\s*string\s*[;,]?\s*(?:readonly\s+)?it\??:\s*string\b/g,
  },
]

/**
 * Where a per-language VALUE `{ en: …, it: … }` is allowed, each with its reason.
 * Only the `table` rule honours this list; the other rules judge these files too.
 *
 *  - `remote-builtin-components.ts`: `nameI18n` of a remote layout component is a
 *    WIRE shape, it crosses a process boundary to the viewer, which reads
 *    `{ en, it }` strings (the schema is a type, which the `shape` rule judges);
 *  - `scripts/i18n/catalog.ts`: a TOOL that holds the `en.json` / `it.json` pair
 *    of a catalog, files and not texts;
 *
 * Not on the list, and not judged: a table whose every locale value is a JSON
 * catalog FILE imported by name (`import en from './en.json'` or `const en = require('./en.json')`, then `{ en, it }`
 * or `en: enBundle`). That is catalog data assembled per language, and a new
 * language is one more import: the addons' `i18n/index.ts` bundles and the
 * notification centre's `NC_TEXT_BUNDLES` (`check-nc-text-catalog` judges its files).
 * It cannot be built from the registry, a static JSON import needs a literal path.
 *
 * The hero text wire is built per registry locale in `hero-resolve.ts` and
 * spells no literal, so it needs no entry. Nothing here is debt: a bilingual
 * dictionary of TEXTS never belongs on this list, it moves to a catalog.
 */
export const LOCALE_TABLE_ALLOWED: ReadonlySet<string> = new Set([
  'packages/types/src/remote/remote-builtin-components.ts',
  'scripts/i18n/catalog.ts',
])

function isOutOfScope(rel: string): boolean {
  return (
    rel === REGISTRY ||
    rel.includes('/generated/') ||
    rel.includes('/fixtures/') ||
    rel.includes('/__fixtures__/')
  )
}

/** The property name of a member, when it is spelled as a plain name (`en`, `'en'`, `["en"]`, `` `en` ``) or shorthand. */
function memberName(member: ts.ObjectLiteralElementLike): string | undefined {
  if (ts.isSpreadAssignment(member)) return undefined
  const name = member.name
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name))
    return name.text
  if (ts.isComputedPropertyName(name)) {
    const inner = name.expression
    if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) return inner.text
  }
  return undefined
}

/** `z.string()`, `z.object({…}).min(1)`: a schema, a type position written as a value. */
function isZodExpression(node: ts.Expression): boolean {
  let current: ts.Expression = node
  for (;;) {
    if (ts.isCallExpression(current)) current = current.expression
    else if (ts.isPropertyAccessExpression(current)) current = current.expression
    else break
  }
  return ts.isIdentifier(current) && current.text === 'z'
}

function isLocaleName(name: string | undefined): boolean {
  return name !== undefined && SUPPORTED_LOCALES.some((l) => l === name)
}

/** `require('./en.json')`: how a CommonJS file loads a catalog file by name. */
function isJsonRequire(node: ts.Expression | undefined): boolean {
  if (node === undefined || !ts.isCallExpression(node)) return false
  if (!ts.isIdentifier(node.expression) || node.expression.text !== 'require') return false
  const [argument] = node.arguments
  return argument !== undefined && ts.isStringLiteral(argument) && argument.text.endsWith('.json')
}

/** The names a file binds to a `.json` module (`import en from './en.json'`, `const en = require('./en.json')`): catalog files, not texts. */
function jsonBindings(sf: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>()
  for (const statement of sf.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && isJsonRequire(declaration.initializer)) {
          names.add(declaration.name.text)
        }
      }
      continue
    }
    if (!ts.isImportDeclaration(statement)) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
    if (!statement.moduleSpecifier.text.endsWith('.json')) continue
    const name = statement.importClause?.name
    if (name !== undefined) names.add(name.text)
  }
  return names
}

/**
 * A locale member whose value is a catalog FILE imported by name (`en: enBundle`,
 * shorthand `en`, or `en: { translation: en }`): the table assembles shipped
 * catalog files per language, it holds no text.
 */
function isCatalogFile(member: ts.ObjectLiteralElementLike, json: ReadonlySet<string>): boolean {
  if (ts.isShorthandPropertyAssignment(member)) return json.has(member.name.text)
  if (!ts.isPropertyAssignment(member)) return false
  const value = member.initializer
  if (ts.isIdentifier(value)) return json.has(value.text)
  if (!ts.isObjectLiteralExpression(value)) return false
  return value.properties.every((inner) => isCatalogFile(inner, json))
}

const LOCALE_WORDS: readonly RegExp[] = SUPPORTED_LOCALES.map((l) => new RegExp(`\\b${l}\\b`))

/** Object literals that name at least two registry locales as properties. */
function findTables(rel: string, code: string): readonly LocaleDeclarationFinding[] {
  if (LOCALE_WORDS.filter((re) => re.test(code)).length < 2) return []
  const sf = ts.createSourceFile(rel, code, ts.ScriptTarget.Latest, false)
  const found: LocaleDeclarationFinding[] = []
  const json = jsonBindings(sf)
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const locales = node.properties.filter(
        (member) =>
          isLocaleName(memberName(member)) &&
          !(ts.isPropertyAssignment(member) && isZodExpression(member.initializer)),
      )
      const first = locales[0]
      const isBundle = locales.every((member) => isCatalogFile(member, json))
      if (first !== undefined && locales.length >= 2 && !isBundle) {
        const { line } = sf.getLineAndCharacterOfPosition(first.getStart(sf))
        found.push({ file: rel, line: line + 1, kind: 'table' })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** `'it'`, `"en"` or `` `it` ``: a registry locale written as a literal. */
function localeLiteral(node: ts.Node): boolean {
  return (
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
    isLocaleName(node.text)
  )
}

/** An `===` / `!==` / `==` / `!=` with a registry locale literal on one side. */
function comparesToLocale(node: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(node)) return comparesToLocale(node.expression)
  if (!ts.isBinaryExpression(node)) return false
  const op = node.operatorToken.kind
  const equality =
    op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
    op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
    op === ts.SyntaxKind.EqualsEqualsToken ||
    op === ts.SyntaxKind.ExclamationEqualsToken
  if (equality) return localeLiteral(node.left) || localeLiteral(node.right)
  const logical = op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken
  return logical && (comparesToLocale(node.left) || comparesToLocale(node.right))
}

/** A locale tag or a format name (`it-IT`, `en`): data for an API, not a sentence. */
const TAG_LIKE = /^[a-z]{2,3}([-_][A-Za-z]{2,4})?$/

/** A string literal (or template) that is TEXT: not a bare locale tag. */
function textLiteral(node: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(node)) return textLiteral(node.expression)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return !TAG_LIKE.test(node.text)
  }
  return ts.isTemplateExpression(node)
}

/** A `return 'text'` anywhere in `node`, nested functions aside. */
function returnsText(node: ts.Node): boolean {
  let found = false
  const visit = (n: ts.Node): void => {
    if (found || ts.isFunctionLike(n)) return
    if (ts.isReturnStatement(n) && n.expression !== undefined && textLiteral(n.expression)) {
      found = true
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  return found
}

/** `[['en', a], ['it', b]]`: pairs keyed by registry locales. */
function localePairs(node: ts.Expression | undefined): boolean {
  if (node === undefined || !ts.isArrayLiteralExpression(node)) return false
  const keyed = node.elements.filter((e) => {
    if (!ts.isArrayLiteralExpression(e)) return false
    const [key] = e.elements
    return key !== undefined && localeLiteral(key)
  })
  return keyed.length >= 2
}

function isFromEntries(call: ts.CallExpression): boolean {
  const callee = call.expression
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === 'fromEntries' &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'Object'
  )
}

/** A two-language choice written as code (see the `choice` rule). */
function findChoices(rel: string, code: string): readonly LocaleDeclarationFinding[] {
  if (!/['"`](?:en|it)['"`]/.test(code)) return []
  const sf = ts.createSourceFile(rel, code, ts.ScriptTarget.Latest, false)
  const found: LocaleDeclarationFinding[] = []
  const report = (node: ts.Node): void => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    found.push({ file: rel, line: line + 1, kind: 'choice' })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isConditionalExpression(node) && comparesToLocale(node.condition)) {
      if (textLiteral(node.whenTrue) || textLiteral(node.whenFalse)) {
        report(node)
        return // a chain of ternaries is one choice
      }
    } else if (ts.isIfStatement(node) && comparesToLocale(node.expression)) {
      if (returnsText(node.thenStatement)) {
        report(node)
        return // `else if` chains are one choice
      }
    } else if (ts.isSwitchStatement(node)) {
      const cases = node.caseBlock.clauses.filter(
        (c) => ts.isCaseClause(c) && localeLiteral(c.expression),
      )
      if (cases.length >= 2 && cases.some((c) => c.statements.some((s) => returnsText(s)))) {
        report(node)
        return
      }
    } else if (ts.isCallExpression(node) && isFromEntries(node) && localePairs(node.arguments[0])) {
      report(node)
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'Map' &&
      localePairs(node.arguments?.[0])
    ) {
      report(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

function lineOf(code: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) if (code[i] === '\n') line++
  return line
}

export function findLocaleDeclarations(
  files: readonly LocaleRegistryInput[],
): readonly LocaleDeclarationFinding[] {
  const findings: LocaleDeclarationFinding[] = []
  for (const { rel, code } of files) {
    if (isOutOfScope(rel)) continue
    for (const { kind, re } of PATTERNS) {
      for (const match of code.matchAll(re)) {
        findings.push({ file: rel, line: lineOf(code, match.index), kind })
      }
    }
    if (!LOCALE_TABLE_ALLOWED.has(rel)) findings.push(...findTables(rel, code))
    findings.push(...findChoices(rel, code))
  }
  return findings
}

export function scanRepository(root: string): readonly LocaleDeclarationFinding[] {
  return findLocaleDeclarations(walkSources(root, ['packages', 'server/backend/src', 'scripts']))
}

function main(): void {
  const findings = scanRepository(ROOT)
  process.exit(
    runRatchetGuard(
      {
        name: 'check-locale-registry',
        rule:
          'the languages are declared only in packages/types/src/i18n/locales.ts — ' +
          'import Locale / LocaleSchema / SUPPORTED_LOCALES instead of spelling them:',
        counts: countByBucket(findings.map((f) => f.file)),
        detail: (bucket) =>
          findings.filter((f) => f.file === bucket).map((f) => `${f.file}:${f.line}  ${f.kind}`),
      },
      process.argv.slice(2),
    ),
  )
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
