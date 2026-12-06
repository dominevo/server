#!/usr/bin/env tsx
/**
 * A headless table column says what it becomes on a phone (planning#960, D1136).
 *
 * `TableColumn.mobile` is required by the type; this guard covers what a type
 * cannot see through a looser annotation (an inferred literal, a widened
 * array) and checks the role set itself:
 *
 *   1. every column literal under a `columns:` property has a `mobile` from the
 *      vocabulary `primary | keep | detail | sheet | hidden`;
 *   2. a list written whole (no spreads) has exactly ONE `primary` and at most
 *      THREE `keep`.
 *
 * Scope: `packages/<pkg>/src/rn-app/**` and `packages/ui-library/src/headless/**`,
 * specs and `__tests__` excluded. The twin for web `DataColumn`s is
 * `check-table-mobile-roles.ts`.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const MAX_KEEP_COLUMNS = 3
const ROLES: readonly string[] = ['primary', 'keep', 'detail', 'sheet', 'hidden']
const SCOPE = /^packages\/(?:[^/]+\/src\/rn-app|ui-library\/src\/headless)\/.*\.tsx?$/
const EXEMPT = /(?:^|\/)(?:__tests__|__mocks__)\/|\.(?:spec|test)\.tsx?$/

export interface ColumnFinding {
  readonly line: number
  readonly message: string
}

export function inScope(file: string): boolean {
  return SCOPE.test(file) && !EXEMPT.test(file)
}

function propertyNamed(
  obj: ts.ObjectLiteralExpression,
  name: string,
): ts.PropertyAssignment | null {
  for (const p of obj.properties) {
    if (
      ts.isPropertyAssignment(p) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
      p.name.text === name
    ) {
      return p
    }
  }
  return null
}

function roleOf(obj: ts.ObjectLiteralExpression): string | null {
  const p = propertyNamed(obj, 'mobile')
  if (p === null) return null
  let v: ts.Expression = p.initializer
  while (ts.isAsExpression(v) || ts.isParenthesizedExpression(v)) v = v.expression
  return ts.isStringLiteralLike(v) ? v.text : '<non-literal>'
}

/** Every finding in one source text. */
export function findColumnFindings(source: string, fileName = 'x.ts'): ColumnFinding[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: ColumnFinding[] = []
  const lineOf = (n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'columns' &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      checkList(node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  const checkList = (list: ts.ArrayLiteralExpression): void => {
    let primaries = 0
    let keeps = 0
    let whole = true
    for (const el of list.elements) {
      if (!ts.isObjectLiteralExpression(el)) {
        whole = false
        continue
      }
      const role = roleOf(el)
      if (role === null) {
        found.push({
          line: lineOf(el),
          message: 'column without a `mobile` role',
        })
      } else if (!ROLES.includes(role)) {
        found.push({
          line: lineOf(el),
          message: `\`mobile: ${role}\` is not one of ${ROLES.join(' | ')}`,
        })
      }
      if (role === 'primary') primaries += 1
      if (role === 'keep') keeps += 1
    }
    if (whole && primaries !== 1) {
      found.push({
        line: lineOf(list),
        message: `a column list needs exactly one \`primary\` (found ${primaries})`,
      })
    }
    if (keeps > MAX_KEEP_COLUMNS) {
      found.push({
        line: lineOf(list),
        message: `more than ${MAX_KEEP_COLUMNS} \`keep\` columns (${keeps})`,
      })
    }
  }
  visit(sf)
  return found
}

function trackedFiles(): string[] {
  return execFileSync('git', ['ls-files', 'packages'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter((f) => f !== '' && inScope(f))
}

function main(): void {
  const bad = trackedFiles().flatMap((file) =>
    findColumnFindings(readFileSync(path.join(ROOT, file), 'utf8'), file).map(
      (f) => `${file}:${f.line}  ${f.message}`,
    ),
  )
  if (bad.length > 0) {
    console.error(`check-table-column-mobile-role: ${bad.length} finding(s)\n${bad.join('\n')}`)
    process.exit(1)
  }
  console.log('check-table-column-mobile-role: ok')
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main()
