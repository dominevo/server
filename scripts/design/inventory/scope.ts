/** What an identifier stands for where it is written: a local, a parameter, a declaration of some file. */
import ts from 'typescript'
import { bindsName, type Declared, declarationIn, type SourceProject } from './project.js'

export type Meaning =
  | { readonly kind: 'declared'; readonly declared: Declared; readonly local: boolean }
  | { readonly kind: 'parameter' }
  /** Imported from a package that is not read. */
  | { readonly kind: 'outside'; readonly from: string }
  | { readonly kind: 'nothing' }

const NOTHING: Meaning = { kind: 'nothing' }
const PARAMETER: Meaning = { kind: 'parameter' }

const statementsOf = (node: ts.Node): readonly ts.Statement[] =>
  ts.isBlock(node) || ts.isCaseClause(node) || ts.isDefaultClause(node) ? node.statements : []

function boundByLoop(node: ts.Node, name: string): boolean {
  if (ts.isCatchClause(node)) {
    return node.variableDeclaration !== undefined && bindsName(node.variableDeclaration.name, name)
  }
  if (!ts.isForStatement(node) && !ts.isForOfStatement(node) && !ts.isForInStatement(node)) {
    return false
  }
  const { initializer } = node
  return (
    initializer !== undefined &&
    ts.isVariableDeclarationList(initializer) &&
    initializer.declarations.some((one) => bindsName(one.name, name))
  )
}

export function meaningOf(project: SourceProject, identifier: ts.Identifier): Meaning {
  const source = identifier.getSourceFile()
  const name = identifier.text
  for (let node: ts.Node = identifier.parent; !ts.isSourceFile(node); node = node.parent) {
    if (ts.isFunctionLike(node) && node.parameters.some((one) => bindsName(one.name, name))) {
      return PARAMETER
    }
    if (boundByLoop(node, name)) return PARAMETER
    for (const statement of statementsOf(node)) {
      const found = declarationIn(statement, name)
      if (found !== null) {
        return {
          kind: 'declared',
          declared: { file: source.fileName, name, node: found },
          local: true,
        }
      }
    }
  }
  const declared = project.lookup(source.fileName, name)
  if (declared !== null) return { kind: 'declared', declared, local: false }
  return importedFrom(source, name) ?? NOTHING
}

function importedFrom(source: ts.SourceFile, name: string): Meaning | null {
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue
    }
    const { importClause, moduleSpecifier } = statement
    const named = importClause?.namedBindings
    const binds =
      importClause?.name?.text === name ||
      (named !== undefined &&
        (ts.isNamespaceImport(named)
          ? named.name.text === name
          : named.elements.some((element) => element.name.text === name)))
    if (binds) return { kind: 'outside', from: moduleSpecifier.text }
  }
  return null
}

/** Under `as const`, `satisfies`, `!` and parentheses. */
export function bare(node: ts.Expression): ts.Expression {
  return ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isParenthesizedExpression(node)
    ? bare(node.expression)
    : node
}

export function propertyOf(object: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  for (const property of object.properties) {
    if (property.name === undefined || nameText(property.name) !== name) continue
    if (ts.isPropertyAssignment(property)) return bare(property.initializer)
    if (ts.isShorthandPropertyAssignment(property)) return property.name
    if (ts.isGetAccessorDeclaration(property)) return returnedFrom(property)
  }
  return null
}

/** `get label() { return t('x') }` */
function returnedFrom(getter: ts.GetAccessorDeclaration): ts.Expression | null {
  const last = getter.body?.statements.at(-1)
  return last !== undefined && ts.isReturnStatement(last) && last.expression
    ? bare(last.expression)
    : null
}

export const nameText = (name: ts.PropertyName): string | null =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)
    ? name.text
    : null

/** The expression a name leads to, followed through constants, `useMemo(() => …)` and properties. */
export function settle(project: SourceProject, start: ts.Expression, depth = 0): ts.Expression {
  const node = bare(start)
  if (depth > 12) return node
  if (ts.isIdentifier(node)) {
    const meaning = meaningOf(project, node)
    return meaning.kind === 'declared' && ts.isExpression(meaning.declared.node)
      ? settle(project, meaning.declared.node, depth + 1)
      : node
  }
  if (ts.isPropertyAccessExpression(node)) {
    const owner = settle(project, node.expression, depth + 1)
    const value = ts.isObjectLiteralExpression(owner) ? propertyOf(owner, node.name.text) : null
    return value === null ? node : settle(project, value, depth + 1)
  }
  if (ts.isCallExpression(node) && node.expression.getText() === 'useMemo') {
    const made = node.arguments[0]
    if (made !== undefined && ts.isArrowFunction(made) && !ts.isBlock(made.body)) {
      return settle(project, made.body, depth + 1)
    }
  }
  return node
}

/** A text written out in the code, constants and joins of texts included; `null` when it is made at run time. */
export function textOf(project: SourceProject, expression: ts.Expression): string | null {
  const node = settle(project, expression)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [left, right] = [textOf(project, node.left), textOf(project, node.right)]
    return left === null || right === null ? null : left + right
  }
  if (!ts.isTemplateExpression(node)) return null
  const parts = node.templateSpans.map((span) => {
    const value = textOf(project, span.expression)
    return value === null ? null : value + span.literal.text
  })
  return parts.some((part) => part === null) ? null : node.head.text + parts.join('')
}
