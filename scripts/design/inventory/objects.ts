/** What an object in the code says to a person: a section of a page, a link, a column, a filter. */
import ts from 'typescript'
import type { SourceProject } from './project.js'
import { propertyOf, textOf } from './scope.js'
import { placeOf, type Surface } from './surfaces.js'
import type { Said, Words } from './words.js'

const BODY = ['Body', 'Component', 'component', 'render'] as const
const LEADS = ['to', 'href'] as const
/** The box to search in is named by these, on an element or in an object of texts. */
export const SEARCH_LABELS = ['searchLabel', 'searchPlaceholder'] as const

export function addField(surface: Surface, label: string, node: ts.Node): void {
  if (!surface.fields.has(label)) surface.fields.set(label, { label, where: placeOf(node) })
}

export class ObjectReader {
  constructor(
    private readonly project: SourceProject,
    private readonly words: Words,
  ) {}

  read(node: ts.ObjectLiteralExpression, surface: Surface): void {
    this.keyed(node, surface)
    const header = this.said(node, 'header')
    if (header !== null) surface.columns.add(header.text)
    if (holdsHeaders(node)) this.headers(node, surface)
    // `{ id: 'type', label: 'Type', facets }`: one filter of a table.
    const filter = propertyOf(node, 'facets') === null ? null : this.said(node, 'label')
    if (filter !== null) addField(surface, filter.text, node)
    const clear = this.said(node, 'clearLabel')
    if (clear !== null) surface.controls.add(clear.text)
    const search = SEARCH_LABELS.map((name) => this.said(node, name)).find((one) => one !== null)
    if (search) addField(surface, search.text, node)
  }

  private said(node: ts.ObjectLiteralExpression, name: string): Said | null {
    const value = propertyOf(node, name)
    return value === null ? null : this.words.said(value)
  }

  /** `const headers = { name: t('name'), … }` */
  private headers(node: ts.ObjectLiteralExpression, surface: Surface): void {
    for (const property of node.properties) {
      const said = ts.isPropertyAssignment(property) ? this.words.said(property.initializer) : null
      if (said !== null) surface.columns.add(said.text)
    }
  }

  /** `{ titleKey, Body }`: a section of a page that is a list of them; `{ labelKey, to }`: a link. */
  private keyed(node: ts.ObjectLiteralExpression, surface: Surface): void {
    const key = propertyOf(node, 'titleKey') ?? propertyOf(node, 'labelKey')
    const written = key === null ? null : textOf(this.project, key)
    if (written === null) return
    const said = this.words.ofKey(written, node.getSourceFile().fileName)
    if (said === null) return
    if (BODY.some((name) => propertyOf(node, name) !== null)) surface.sections.add(said.text)
    else if (LEADS.some((name) => propertyOf(node, name) !== null)) surface.controls.add(said.text)
  }
}

/** The value of `headers`, of a property of that name, or what a function that makes columns is given. */
function holdsHeaders({ parent }: ts.ObjectLiteralExpression): boolean {
  if (ts.isCallExpression(parent)) return /columns$/i.test(parent.expression.getText())
  const isValue = ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)
  return isValue && /headers$/i.test(parent.name.getText())
}
