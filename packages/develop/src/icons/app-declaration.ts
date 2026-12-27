/**
 * Finds the one app declaration of an addon whose icon can be replaced safely.
 * The sources are parsed, so a comment or a string is never taken for code, and
 * anything short of certain is left to the author.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { parseSync, types as t } from '@babel/core'
import { listSources } from './addon-files.js'

const APP_SOURCE_MARK = /\bAppDeclaration\b|app-source/
/** What every app declaration has; a menu row or a page entry lacks some of them. */
const DECLARATION_KEYS = ['id', 'label', 'icon', 'entry', 'reach'] as const

export interface AppIconLiteral {
  readonly file: string
  readonly text: string
  /** The offsets of the icon's value in `text`. */
  readonly start: number
  readonly end: number
  readonly kind: 'glyph' | 'image'
  readonly asset: string | undefined
}

export type AppIconSearch =
  | { readonly kind: 'found'; readonly icon: AppIconLiteral }
  /** Why no source is edited, for the author. */
  | { readonly kind: 'by-hand'; readonly reason: string }

function keyOf(property: t.ObjectExpression['properties'][number]): string | undefined {
  if (t.isSpreadElement(property) || property.computed) return undefined
  if (t.isIdentifier(property.key)) return property.key.name
  return t.isStringLiteral(property.key) ? property.key.value : undefined
}

/** A spread next to an icon may complete a declaration, or override one: it counts, and is not edited. */
function mayBeDeclaration(node: t.ObjectExpression): boolean {
  const keys = node.properties.map(keyOf)
  if (node.properties.some((property) => t.isSpreadElement(property))) return keys.includes('icon')
  return DECLARATION_KEYS.every((key) => keys.includes(key))
}

/** The object expressions that are, or may be, app declarations; null when the file does not parse. */
function declarationsIn(text: string): readonly t.ObjectExpression[] | null {
  try {
    const tree = parseSync(text, {
      babelrc: false,
      configFile: false,
      sourceType: 'module',
      parserOpts: { plugins: ['typescript'] },
    })
    if (!tree) return null
    const found: t.ObjectExpression[] = []
    t.traverseFast(tree, (node) => {
      if (t.isObjectExpression(node) && mayBeDeclaration(node)) found.push(node)
    })
    return found
  } catch {
    // A syntax this parser does not read is the author's to edit, not a failure of the install.
    return null
  }
}

/** The icon of a declaration, when it is one object of plain strings. */
function plainIcon(
  file: string,
  text: string,
  declaration: t.ObjectExpression,
): AppIconLiteral | null {
  if (declaration.properties.some((property) => t.isSpreadElement(property))) return null
  const icons = declaration.properties.filter((property) => keyOf(property) === 'icon')
  const property = icons.length === 1 ? icons[0] : undefined
  if (!t.isObjectProperty(property) || !t.isObjectExpression(property.value)) return null
  const { start, end, properties } = property.value
  if (typeof start !== 'number' || typeof end !== 'number') return null

  const values = new Map<string, string>()
  for (const part of properties) {
    const key = keyOf(part)
    if (key === undefined || !t.isObjectProperty(part) || !t.isStringLiteral(part.value)) {
      return null
    }
    values.set(key, part.value.value)
  }
  const kind = values.get('kind')
  if (kind !== 'glyph' && kind !== 'image') return null
  return { file, text, start, end, kind, asset: values.get('asset') }
}

export function findAppIcon(root: string): AppIconSearch {
  const sources = listSources(root)
    .map((file) => ({ file, text: fs.readFileSync(path.join(root, file), 'utf8') }))
    .filter(({ text }) => APP_SOURCE_MARK.test(text))
    .map((source) => ({ ...source, declarations: declarationsIn(source.text) }))

  const unread = sources.filter(({ declarations }) => declarations === null)
  if (unread.length > 0) {
    const files = unread.map(({ file }) => file).join(', ')
    return { kind: 'by-hand', reason: `${files} could not be read as TypeScript` }
  }
  const found = sources.flatMap(({ file, text, declarations }) =>
    (declarations ?? []).map((declaration) => ({ file, text, declaration })),
  )
  const only = found[0]
  if (only === undefined) {
    return { kind: 'by-hand', reason: 'no app declaration was found under src' }
  }
  if (found.length > 1) {
    const files = [...new Set(found.map(({ file }) => file))].join(', ')
    return { kind: 'by-hand', reason: `several app declarations were found (${files})` }
  }
  const icon = plainIcon(only.file, only.text, only.declaration)
  return icon === null
    ? { kind: 'by-hand', reason: `the icon in ${only.file} is not a plain literal` }
    : { kind: 'found', icon }
}
