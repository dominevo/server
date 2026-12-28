/** Small questions about a piece of a syntax tree. */
import ts from 'typescript'
import type { SourceProject } from './project.js'
import { textOf } from './scope.js'

export type Element = ts.JsxElement | ts.JsxSelfClosingElement
export type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction

export const isElement = (node: ts.Node): node is Element =>
  ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)

export const isFunctionNode = (node: ts.Node): node is FunctionNode =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)

const openingOf = (element: Element): ts.JsxOpeningElement | ts.JsxSelfClosingElement =>
  ts.isJsxElement(element) ? element.openingElement : element

export const tagOf = (element: Element): ts.JsxTagNameExpression => openingOf(element).tagName
export const attributesOf = (element: Element): readonly ts.JsxAttributeLike[] =>
  openingOf(element).attributes.properties

/** What an attribute is given: `title="x"`, `title={x}`, `title=<b/>`. */
export function attributeValue(element: Element, name: string): ts.Expression | null {
  for (const attribute of attributesOf(element)) {
    if (ts.isJsxAttribute(attribute) && attribute.name.getText() === name) return valueIn(attribute)
  }
  return null
}

export function valueIn(attribute: ts.JsxAttribute): ts.Expression | null {
  const value = attribute.initializer
  if (value === undefined) return null
  return ts.isJsxExpression(value) ? (value.expression ?? null) : value
}

/** The first identifier of `<Foo.Bar>`; `null` for `<div>`. */
export function componentOf(element: Element): ts.Identifier | null {
  let tag: ts.Node = tagOf(element)
  while (ts.isPropertyAccessExpression(tag)) tag = tag.expression
  return ts.isIdentifier(tag) && (/^[A-Z]/.test(tag.text) || tag !== tagOf(element)) ? tag : null
}

export function someInside(node: ts.Node, test: (one: ts.Node) => boolean): boolean {
  return test(node) || (ts.forEachChild(node, (child) => someInside(child, test)) ?? false)
}

/** The nodes of a function that run with it: not those of the functions written in it. */
export function ownNodes(node: ts.Node, visit: (one: ts.Node) => void): void {
  ts.forEachChild(node, (child) => {
    if (ts.isFunctionLike(child)) return
    visit(child)
    ownNodes(child, visit)
  })
}

/** What a function returns, one by one: both sides of a condition, nothing for `null`. */
export function returnedBy(node: FunctionNode): readonly ts.Expression[] {
  if (node.body === undefined) return []
  if (!ts.isBlock(node.body)) return alternatives(node.body)
  const found: ts.Expression[] = []
  ownNodes(node.body, (one) => {
    if (ts.isReturnStatement(one) && one.expression) found.push(...alternatives(one.expression))
  })
  return found
}

function alternatives(node: ts.Expression): readonly ts.Expression[] {
  if (ts.isParenthesizedExpression(node)) return alternatives(node.expression)
  if (ts.isConditionalExpression(node)) {
    return [...alternatives(node.whenTrue), ...alternatives(node.whenFalse)]
  }
  if (isBinary(node, ts.SyntaxKind.AmpersandAmpersandToken)) return alternatives(node.right)
  return node.kind === ts.SyntaxKind.NullKeyword ? [] : [node]
}

const isBinary = (node: ts.Node, operator: ts.SyntaxKind): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === operator

/** `tab === 'users'`: `users`. */
export function comparedText(project: SourceProject, condition: ts.Expression): string | null {
  const node = ts.isParenthesizedExpression(condition) ? condition.expression : condition
  if (!isBinary(node, ts.SyntaxKind.EqualsEqualsEqualsToken)) return null
  const [left, right] = [textOf(project, node.left), textOf(project, node.right)]
  return left === null ? right : right === null ? left : null
}

export interface Branch {
  readonly text: string
  readonly shown: ts.Node
  /** What is still to be read of the expression. */
  readonly rest: readonly ts.Node[]
}

const draws = (node: ts.Node): boolean =>
  someInside(node, (one) => isElement(one) || ts.isJsxFragment(one))

/** `tab === 'users' && <Users/>`, `tab === 'users' ? <Users/> : …`, `case 'users': return <Users/>`. */
export function branchOf(project: SourceProject, node: ts.Node): Branch | null {
  if (isBinary(node, ts.SyntaxKind.AmpersandAmpersandToken)) {
    const text = draws(node.right) ? comparedText(project, node.left) : null
    return text === null ? null : { text, shown: node.right, rest: [] }
  }
  if (ts.isConditionalExpression(node)) {
    const text = draws(node.whenTrue) ? comparedText(project, node.condition) : null
    return text === null ? null : { text, shown: node.whenTrue, rest: [node.whenFalse] }
  }
  if (!ts.isCaseClause(node) || !draws(node)) return null
  const text = textOf(project, node.expression)
  const only = node.statements[0]
  return text === null || only === undefined || node.statements.length > 1
    ? null
    : { text, shown: only, rest: [] }
}

/** The name at the top of the file that the node is in: the component, or the constant. */
export function ownerOf(node: ts.Node): string {
  let top = node
  while (top.parent !== undefined && !ts.isSourceFile(top.parent)) top = top.parent
  if ((ts.isFunctionDeclaration(top) || ts.isClassDeclaration(top)) && top.name)
    return top.name.text
  if (ts.isVariableStatement(top)) {
    const [first] = top.declarationList.declarations
    if (first !== undefined && ts.isIdentifier(first.name)) return first.name.text
  }
  return (node.getSourceFile().fileName.split('/').at(-1) ?? '').replace(/\.tsx?$/, '')
}

/** In code, the conditions an expression inside `root` is under. */
export function conditionsOn(node: ts.Node, root: ts.Node): readonly string[] {
  const found: string[] = []
  for (let one = node; one !== root && one.parent !== undefined; one = one.parent) {
    const above = one.parent
    if (isBinary(above, ts.SyntaxKind.AmpersandAmpersandToken) && above.right === one) {
      found.push(above.left.getText())
    } else if (ts.isConditionalExpression(above) && above.condition !== one) {
      const text = above.condition.getText()
      found.push(above.whenTrue === one ? text : `not (${text})`)
    } else if (ts.isIfStatement(above) && above.expression !== one) {
      const text = above.expression.getText()
      found.push(above.thenStatement === one ? text : `not (${text})`)
    }
  }
  return found.toReversed().map((text) => text.replaceAll(/\s+/g, ' '))
}
