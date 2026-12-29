/**
 * The dashboard widgets, styles and sizes as the CODE has them. The rules of the styles are imported and
 * asked; the table of the widgets is read as text, because importing it loads every component.
 * Whatever cannot be read stops the run: a catalogue that quietly misses a widget is worse than none.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import {
  type DrawnStyle,
  ownSubjectOf,
  type StyleSubject,
  scaleOf,
  stylesOf,
} from '../../../packages/addon-admin-ui/src/dashboards/model/style-sizes.js'
import { CoreWidgetIdSchema } from '../../../packages/types/src/schemas/dashboard.js'

const DASHBOARDS = 'packages/addon-admin-ui/src/dashboards'
export const REGISTRY_FILE = `${DASHBOARDS}/widgets/registry.ts`
export const STYLES_FILE = `${DASHBOARDS}/model/style-sizes.ts`
export const OFFERS_FILE = `${DASHBOARDS}/edit/offers.ts`

export interface VariantGroup {
  /** `null` = drawn without a style. */
  readonly style: string | null
  /** What the device is, for a style whose form depends on it. */
  readonly kind: string | null
  /** `2x3`: columns by rows. */
  readonly sizes: readonly string[]
}

export interface DashboardWidgetVariants {
  readonly id: string
  /** Nobody can add it any more; pages that have it still draw it. */
  readonly placedOnly: boolean
  readonly variants: readonly VariantGroup[]
}

/** The text of a file of the repository. */
export type ReadFile = (file: string) => string

/** What the code answers when it is asked, and is not read as text. */
export interface StyleRules {
  readonly widgetIds: readonly string[]
  /** What a widget is of whatever its device is, as `sensor-chart` is of a reading; or `null`. */
  readonly ownKindOf: (widgetId: string) => StyleSubject | null
  readonly stylesOf: (subject: StyleSubject) => readonly DrawnStyle[]
  readonly sizesOf: (subject: StyleSubject, style: DrawnStyle, modes: number) => readonly string[]
}

const parse = (read: ReadFile, file: string): ts.SourceFile =>
  ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)

/** Under `as const`, `satisfies` and parentheses. */
function bare(node: ts.Expression): ts.Expression {
  return ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isParenthesizedExpression(node)
    ? bare(node.expression)
    : node
}

function constantIn(source: ts.SourceFile, name: string): ts.Expression {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const one of statement.declarationList.declarations) {
      if (ts.isIdentifier(one.name) && one.name.text === name && one.initializer) {
        return bare(one.initializer)
      }
    }
  }
  throw new Error(`${source.fileName}: no constant "${name}"`)
}

const nameOf = (property: ts.ObjectLiteralElementLike): string | null =>
  property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
    ? property.name.text
    : null

function valueOf(object: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  for (const property of object.properties) {
    if (ts.isPropertyAssignment(property) && nameOf(property) === name) {
      return bare(property.initializer)
    }
  }
  return null
}

/** `[size(1, 1), size(2, 1)]` as `['1x1', '2x1']`. */
function sizesIn(node: ts.Expression | null, where: string): readonly string[] {
  if (node === null || !ts.isArrayLiteralExpression(node)) {
    throw new Error(`${where}: "sizes" is not a list written out`)
  }
  return node.elements.map((element) => {
    const call = ts.isCallExpression(element) ? element : null
    const cells = call?.arguments.filter(ts.isNumericLiteral).map((one) => one.text) ?? []
    if (cells.length !== 2) throw new Error(`${where}: cannot read the size "${element.getText()}"`)
    return cells.join('x')
  })
}

function registrySizes(read: ReadFile): ReadonlyMap<string, readonly string[]> {
  const table = constantIn(parse(read, REGISTRY_FILE), 'CORE_WIDGETS')
  if (!ts.isObjectLiteralExpression(table)) throw new Error(`${REGISTRY_FILE}: not a table`)
  return new Map(
    table.properties.map((property) => {
      const id = nameOf(property)
      if (id === null || !ts.isPropertyAssignment(property)) {
        throw new Error(`${REGISTRY_FILE}: cannot read "${property.getText().slice(0, 40)}"`)
      }
      const definition = bare(property.initializer)
      if (!ts.isObjectLiteralExpression(definition)) {
        throw new Error(`${REGISTRY_FILE}: "${id}" is not written out`)
      }
      return [id, sizesIn(valueOf(definition, 'sizes'), `${REGISTRY_FILE}: "${id}"`)] as const
    }),
  )
}

/** The words of a union of words, such as `type StyleSubject = 'light' | 'lamp'`. */
function unionIn(read: ReadFile, file: string, name: string): readonly string[] {
  const source = parse(read, file)
  const alias = source.statements.find(
    (one): one is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(one) && one.name.text === name,
  )
  if (!alias || !ts.isUnionTypeNode(alias.type)) throw new Error(`${file}: no union "${name}"`)
  return alias.type.types.map((one) => {
    if (ts.isLiteralTypeNode(one) && ts.isStringLiteral(one.literal)) return one.literal.text
    throw new Error(`${file}: "${name}" holds more than words`)
  })
}

/** The words of a list of words, inside a call such as `new Set([...])` or not. */
function wordsIn(node: ts.Node): readonly string[] {
  if (ts.isStringLiteral(node)) return [node.text]
  return node.getChildren().flatMap(wordsIn)
}

function placedOnlyIds(read: ReadFile): ReadonlySet<string> {
  const offers = constantIn(parse(read, OFFERS_FILE), 'CORE_OFFERS')
  if (!ts.isArrayLiteralExpression(offers)) throw new Error(`${OFFERS_FILE}: not a list`)
  const placed = offers.elements.flatMap((offer) => {
    if (!ts.isObjectLiteralExpression(offer)) {
      throw new Error(`${OFFERS_FILE}: cannot read "${offer.getText().slice(0, 40)}"`)
    }
    const id = valueOf(offer, 'id')
    const only = valueOf(offer, 'placedOnly')?.kind === ts.SyntaxKind.TrueKeyword
    return only && id && ts.isStringLiteral(id) ? [id.text] : []
  })
  return new Set(placed)
}

/** An alarm with more modes than one row holds has sizes of its own. */
export const MANY_MODES_KIND = 'alarm-many-modes'
const FEW_MODES = 4
const MANY_MODES = 6

/** The kinds of the widgets that are of one sort of device. */
const KINDS_OF_WIDGET: Readonly<Record<string, readonly string[]>> = {
  'scene-button': ['scene'],
  'media-player': ['player'],
}

/** What only a widget of its own is of, never the tile of a device (`StyleSubject` says so of each). */
const NEVER_A_TILE: ReadonlySet<string> = new Set(['camera', 'energy', 'weather', 'room', 'lamps'])

const isSubject = (word: string, subjects: readonly string[]): word is StyleSubject =>
  subjects.includes(word)

const CODE_RULES: StyleRules = {
  widgetIds: CoreWidgetIdSchema.options,
  ownKindOf: (widgetId) =>
    ownSubjectOf({ id: 'any', source: 'core', widgetId, devices: [], config: {} }),
  stylesOf,
  sizesOf: (subject, style, modes) =>
    (scaleOf(subject, style, modes)?.sizes ?? []).map(({ w, h }) => `${w}x${h}`),
}

function styledVariants(
  id: string,
  subjects: readonly string[],
  { ownKindOf, stylesOf: drawnStylesOf, sizesOf }: StyleRules,
): readonly VariantGroup[] {
  const own = ownKindOf(id)
  if (own !== null) {
    // There is one kind of it: the name of the widget says it.
    return drawnStylesOf(own).map((style) => ({
      style,
      kind: null,
      sizes: sizesOf(own, style, FEW_MODES),
    }))
  }
  const kinds = KINDS_OF_WIDGET[id] ?? subjects.filter((one) => !NEVER_A_TILE.has(one))
  return kinds.flatMap((kind) => {
    if (!isSubject(kind, subjects)) throw new Error(`${STYLES_FILE}: no kind "${kind}"`)
    const drawn = drawnStylesOf(kind).map((style) => ({
      style,
      kind,
      sizes: sizesOf(kind, style, FEW_MODES),
    }))
    if (kind !== 'alarm') return drawn
    const many = {
      style: 'control',
      kind: MANY_MODES_KIND,
      sizes: sizesOf(kind, 'control', MANY_MODES),
    }
    return [...drawn, many]
  })
}

/** Every widget, style and size the code draws, in the order of the code. */
export function dashboardCodeOf(
  read: ReadFile,
  rules: StyleRules,
): readonly DashboardWidgetVariants[] {
  const sizes = registrySizes(read)
  const subjects = unionIn(read, STYLES_FILE, 'StyleSubject')
  const styled = new Set(wordsIn(constantIn(parse(read, STYLES_FILE), 'STYLED_WIDGETS')))
  const placed = placedOnlyIds(read)
  const missing = rules.widgetIds.filter((id) => !sizes.has(id))
  if (missing.length > 0) throw new Error(`${REGISTRY_FILE}: does not have ${missing.join(', ')}`)
  return rules.widgetIds.map((id) => {
    const plain: VariantGroup = { style: null, kind: null, sizes: sizes.get(id) ?? [] }
    return {
      id,
      placedOnly: placed.has(id),
      variants: styled.has(id) ? [...styledVariants(id, subjects, rules), plain] : [plain],
    }
  })
}

export const readDashboardCode = (root: string): readonly DashboardWidgetVariants[] =>
  dashboardCodeOf((file) => readFileSync(path.join(root, file), 'utf8'), CODE_RULES)
