/** The tabs of a strip, found in whatever expression makes them. */
import ts from 'typescript'
import type { SourceProject } from './project.js'
import { meaningOf, propertyOf, settle, textOf } from './scope.js'
import { conditionsOn, isElement, isFunctionNode, someInside } from './syntax.js'
import type { Said, Words } from './words.js'

export interface FoundTab {
  /** `null` = made at run time. */
  readonly id: string | null
  readonly said: Said | null
  readonly shownWhen: readonly string[]
  readonly node: ts.Expression
}

const ID = ['id', 'value', 'key'] as const
const LABEL = ['label', 'title', 'labelKey', 'titleKey'] as const
const DEPTH = 5

function firstOf(
  node: ts.ObjectLiteralExpression,
  names: readonly string[],
): readonly [string, ts.Expression] | null {
  for (const name of names) {
    const value = propertyOf(node, name)
    if (value !== null) return [name, value]
  }
  return null
}

export function tabsIn(
  project: SourceProject,
  words: Words,
  expression: ts.Expression,
): readonly FoundTab[] {
  const found = new Map<ts.Node, FoundTab>()
  const seen = new Set<ts.Node>()

  const read = (node: ts.Node, root: ts.Node, above: readonly string[], depth: number): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const id = firstOf(node, ID)
      const label = firstOf(node, LABEL)
      if (id !== null && label !== null) {
        const [name, value] = label
        const written = textOf(project, value)
        const said =
          name.endsWith('Key') && written !== null
            ? words.ofKey(written, node.getSourceFile().fileName)
            : words.said(value)
        const shownWhen = [...above, ...conditionsOn(node, root), ...flagsOf(node)]
        found.set(node, { id: textOf(project, id[1]), said, shownWhen, node })
        return
      }
    }
    if (ts.isArrayLiteralExpression(node)) {
      const pair = pairIn(node)
      if (pair !== null) {
        found.set(node, { ...pair, shownWhen: [...above, ...conditionsOn(node, root)], node })
        return
      }
    }
    if (ts.isIdentifier(node) && depth < DEPTH) follow(node, root, above, depth)
    if (ts.isPropertyAccessExpression(node)) return read(node.expression, root, above, depth)
    if (ts.isTypeNode(node)) return
    ts.forEachChild(node, (child) => read(child, root, above, depth))
  }

  /** `['history', t('history')]` */
  const pairIn = (node: ts.ArrayLiteralExpression): Pick<FoundTab, 'id' | 'said'> | null => {
    const [first, second] = node.elements
    if (first === undefined || second === undefined || !ts.isStringLiteral(first)) return null
    const said = ts.isCallExpression(second) ? words.said(second) : null
    return said === null ? null : { id: first.text, said }
  }

  const follow = (
    node: ts.Identifier,
    root: ts.Node,
    above: readonly string[],
    depth: number,
  ): void => {
    const meaning = meaningOf(project, node)
    if (meaning.kind !== 'declared' || seen.has(meaning.declared.node)) return
    seen.add(meaning.declared.node)
    const start = meaning.declared.node
    read(start, start, [...above, ...conditionsOn(node, root)], depth + 1)
  }

  read(expression, expression, [], 0)
  return found.size > 0 ? [...found.values()] : plainNames(project, expression)
}

/** `['general', 'look']`: only the names, the texts are made at run time. */
function plainNames(project: SourceProject, expression: ts.Expression): readonly FoundTab[] {
  const list = settle(project, expression)
  if (!ts.isArrayLiteralExpression(list) || !list.elements.every(ts.isStringLiteral)) return []
  return list.elements.map((node) => ({
    id: textOf(project, node),
    said: null,
    shownWhen: [],
    node,
  }))
}

/** `{ id: 'access', adminOnly: true }`: what the list itself says of when the tab is shown. */
const flagsOf = (node: ts.ObjectLiteralExpression): readonly string[] =>
  node.properties.flatMap((property) => {
    if (!ts.isPropertyAssignment(property)) return []
    const isOn = property.initializer.kind === ts.SyntaxKind.TrueKeyword
    const name = property.name.getText()
    return isOn && /(Only|^requires|^needs)/.test(name) ? [name] : []
  })

type MapCall = ts.CallExpression & { readonly expression: ts.PropertyAccessExpression }
export const isMap = (node: ts.Node): node is MapCall =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === 'map'

/** What holds the chosen tab, by its name: a list of cameras has a chosen one too, and is no strip. */
const CHOSEN = /(tab|mode|section|view|panel|shortcut|sub)$/i

/** `tabs.map((tab) => <button aria-pressed={activeTab === tab.id}>)`: a strip drawn by hand. */
export function drawnStrip(node: ts.CallExpression): ts.Expression | null {
  if (!isMap(node)) return null
  const [draw] = node.arguments
  if (draw === undefined || !isFunctionNode(draw) || !someInside(draw, isElement)) return null
  const given = draw.parameters[0]?.name
  if (given === undefined) return null
  const names = ts.isIdentifier(given)
    ? ID.map((name) => `${given.text}.${name}`)
    : ts.isObjectBindingPattern(given)
      ? given.elements.map((one) => one.name.getText()).filter((one) => ID.some((id) => id === one))
      : []
  const compares = someInside(draw, (one) => {
    if (!ts.isBinaryExpression(one)) return false
    if (one.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return false
    const [left, right] = [one.left.getText(), one.right.getText()]
    return (
      (names.includes(right) && CHOSEN.test(left)) || (names.includes(left) && CHOSEN.test(right))
    )
  })
  return compares ? node.expression.expression : null
}

export interface TabContent {
  readonly id: string
  readonly content: ts.Expression
}

const CONTENT = ['content', 'render', 'body', 'element', 'panel'] as const

/** An object that may be a tab with what it shows: read once the tabs of the page are known. */
export function tabContent(
  project: SourceProject,
  node: ts.ObjectLiteralExpression,
): TabContent | null {
  const id = firstOf(node, ID)
  const written = id === null || firstOf(node, LABEL) === null ? null : textOf(project, id[1])
  if (written === null) return null
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property)) continue
    if (CONTENT.some((name) => name === property.name.getText())) {
      return { id: written, content: property.initializer }
    }
  }
  return null
}
