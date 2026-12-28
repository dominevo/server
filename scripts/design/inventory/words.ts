/** The texts of the interface as a person reads them: `t('key', 'English')` looked up in the catalogue. */
import ts from 'typescript'
import type { SourceProject } from './project.js'
import { meaningOf, settle, textOf } from './scope.js'

export interface Said {
  readonly text: string
  /** The catalogue key, when the text has one: it survives a change of the code around it. */
  readonly key: string | null
}

/** The text of a key, for the package the file is in. */
export type Catalogue = (key: string, file: string) => string | null

const TRANSLATORS: ReadonlySet<string> = new Set(['t', 'translate', 'tr', 'text', 'ui'])
const PLURALS = ['', '_other', '_one'] as const

/** `{{count}} devices` as `… devices`. */
export const plain = (text: string): string =>
  text
    .replaceAll(/\{\{?[^}]*\}?\}/g, '…')
    .replaceAll(/<\/?[^>]+>/g, '')
    .replaceAll(/&nbsp;|\s+/g, ' ')
    .trim()

type Tree = { readonly [key: string]: unknown }
const isTree = (value: unknown): value is Tree =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads both shapes of catalogue: nested, and with dots in the keys. */
export function lookupIn(catalogue: unknown, key: string): string | null {
  for (const plural of PLURALS) {
    const value = valueAt(catalogue, key + plural)
    if (typeof value === 'string') return value
  }
  return null
}

function valueAt(catalogue: unknown, key: string): unknown {
  if (!isTree(catalogue)) return undefined
  if (catalogue[key] !== undefined) return catalogue[key]
  return key
    .split('.')
    .reduce<unknown>((tree, part) => (isTree(tree) ? tree[part] : undefined), catalogue)
}

export class Words {
  constructor(
    private readonly project: SourceProject,
    private readonly catalogue: Catalogue,
  ) {}

  /** The text of a key that is written alone, as in `labelKey: 'nav.home'`. */
  ofKey(key: string, file: string): Said | null {
    return spoken(this.catalogue(key, file) ?? '', key)
  }

  /** What an expression says, or `null` when it is made at run time. */
  said(expression: ts.Expression, depth = 0): Said | null {
    const node = settle(this.project, expression)
    if (depth > 6) return null
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return spoken(node.text, null)
    }
    if (ts.isCallExpression(node)) return this.translated(node)
    if (ts.isConditionalExpression(node)) {
      return either(this.said(node.whenTrue, depth + 1), this.said(node.whenFalse, depth + 1))
    }
    if (ts.isBinaryExpression(node)) return this.chosen(node, depth)
    if (ts.isTemplateExpression(node)) {
      return spoken(
        node.head.text + node.templateSpans.map((one) => `…${one.literal.text}`).join(''),
        null,
      )
    }
    if (ts.isElementAccessExpression(node)) return this.oneOf(node, depth)
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) return this.inside(node, depth + 1)
    return null
  }

  /** `titles[step]`: every title it can be. */
  private oneOf(node: ts.ElementAccessExpression, depth: number): Said | null {
    const table = settle(this.project, node.expression)
    if (!ts.isObjectLiteralExpression(table)) return null
    return table.properties
      .map((one) => (ts.isPropertyAssignment(one) ? this.said(one.initializer, depth + 1) : null))
      .reduce(either, null)
  }

  /** The text between the tags of an element. */
  inside(element: ts.JsxElement | ts.JsxFragment, depth = 0): Said | null {
    if (depth > 6) return null
    const parts = element.children.flatMap((child): readonly Said[] => {
      const one = this.child(child, depth)
      return one === null ? [] : [one]
    })
    const first = parts[0]
    if (first === undefined) return null
    return spoken(
      parts.map(({ text }) => text).join(' '),
      parts.find(({ key }) => key !== null)?.key ?? null,
    )
  }

  private child(child: ts.JsxChild, depth: number): Said | null {
    if (ts.isJsxText(child)) return spoken(child.text, null)
    if (ts.isJsxExpression(child)) {
      return child.expression === undefined ? null : this.said(child.expression, depth + 1)
    }
    return ts.isJsxElement(child) || ts.isJsxFragment(child) ? this.inside(child, depth + 1) : null
  }

  private translated(call: ts.CallExpression): Said | null {
    const callee = call.expression
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText()
    const [first, second] = call.arguments
    if (!TRANSLATORS.has(name) || first === undefined) return null
    const key = textOf(this.project, first)
    if (key === null) return null
    const known = this.catalogue(key, call.getSourceFile().fileName)
    const fallback = second === undefined ? null : textOf(this.project, second)
    return spoken(known ?? fallback ?? '', key)
  }

  /** `title ?? t('x')`, `open && 'x'`. */
  private chosen(node: ts.BinaryExpression, depth: number): Said | null {
    const right = this.said(node.right, depth + 1)
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return right
    const left = this.said(node.left, depth + 1)
    if (node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return left ?? right
    return left === null || right === null
      ? (left ?? right)
      : spoken(left.text + right.text, left.key)
  }

  /** True when the text is a property the component is given, so only its caller knows it. */
  isGiven(expression: ts.Expression): boolean {
    const node = settle(this.project, expression)
    if (ts.isPropertyAccessExpression(node)) return this.isGiven(node.expression)
    if (ts.isBinaryExpression(node)) return this.isGiven(node.left) || this.isGiven(node.right)
    return ts.isIdentifier(node) && meaningOf(this.project, node).kind === 'parameter'
  }
}

function spoken(raw: string, key: string | null): Said | null {
  const text = plain(raw)
  return /[\p{L}\d]/u.test(text) ? { text, key } : null
}

const either = (one: Said | null, other: Said | null): Said | null =>
  one === null || other === null || one.text === other.text
    ? (one ?? other)
    : { text: `${one.text} / ${other.text}`, key: one.key ?? other.key }
