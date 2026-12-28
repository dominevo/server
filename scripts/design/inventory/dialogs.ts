/** Which elements open a dialog, and what its title says. */
import ts from 'typescript'
import type { SourceProject } from './project.js'
import { DIALOG_TAGS, DIALOG_TITLE_TAGS } from './primitives.js'
import { meaningOf } from './scope.js'
import {
  attributeValue,
  componentOf,
  type Element,
  type FunctionNode,
  isElement,
  isFunctionNode,
  returnedBy,
  tagOf,
} from './syntax.js'
import type { Said, Words } from './words.js'

/** `given`: only the caller knows it. */
export type Title =
  | { readonly kind: 'said'; readonly said: Said }
  | { readonly kind: 'given' }
  /** Made at run time inside the dialog. */
  | { readonly kind: 'varies' }
  | { readonly kind: 'none' }

const GIVEN: Title = { kind: 'given' }
const VARIES: Title = { kind: 'varies' }
const NO_TITLE: Title = { kind: 'none' }
/** How many components down the title is looked for. */
const DEPTH = 3

export interface OwnDialog {
  readonly element: Element
  /** What it draws instead, in other cases. */
  readonly others: readonly Element[]
  readonly title: Title
}

export class Dialogs {
  private readonly own = new Map<ts.Node, OwnDialog | null>()

  constructor(
    private readonly project: SourceProject,
    private readonly words: Words,
  ) {}

  /** `<Dialog>` itself, or a component that is a dialog with the title it is given. */
  opens(element: Element): boolean {
    if (DIALOG_TAGS.has(tagOf(element).getText())) return true
    // A title that only its data knows is no title given: the component is one dialog, not a wrapper.
    if (attributeValue(element, 'title') === null) return false
    const drawn = this.drawnBy(element)
    return drawn !== null && this.ownOf(drawn)?.title.kind === 'given'
  }

  /** The dialog a component is, when all it ever draws is one. */
  ownOf(node: FunctionNode): OwnDialog | null {
    const known = this.own.get(node)
    if (known !== undefined) return known
    this.own.set(node, null)
    const drawn = returnedBy(node)
    const dialogs = drawn.filter(isElement).filter((element) => this.isDialog(element))
    const [element, ...others] = dialogs
    const found =
      element === undefined || dialogs.length < drawn.length
        ? null
        : { element, others, title: this.titleOf(element) }
    this.own.set(node, found)
    return found
  }

  private isDialog(element: Element): boolean {
    if (DIALOG_TAGS.has(tagOf(element).getText())) return true
    const drawn = this.drawnBy(element)
    return drawn !== null && this.ownOf(drawn) !== null
  }

  titleOf(element: Element, depth = 0): Title {
    const drawn = this.drawnBy(element)
    const inner = drawn === null || depth > DEPTH ? null : this.ownOf(drawn)
    if (inner !== null && inner.title.kind === 'said') return inner.title
    const title = attributeValue(element, 'title')
    if (title !== null) return this.told(title)
    return this.titleInside(element, depth)
  }

  private titleInside(node: ts.Node, depth: number): Title {
    let best: Title = NO_TITLE
    ts.forEachChild(node, (child) => {
      if (best.kind === 'none') best = this.titleAt(child, depth)
    })
    return best
  }

  private titleAt(node: ts.Node, depth: number): Title {
    if (!isElement(node)) return this.titleInside(node, depth)
    const tag = tagOf(node).getText()
    if (DIALOG_TITLE_TAGS.has(tag) && ts.isJsxElement(node)) return this.titleBetween(node)
    const attribute = /(Header|Content)$/.test(tag) ? attributeValue(node, 'title') : null
    if (attribute !== null) return this.told(attribute)
    const here = this.titleInside(node, depth)
    if (here.kind !== 'none' || depth >= DEPTH) return here
    const drawn = this.drawnBy(node)
    return drawn === null ? NO_TITLE : this.titleInside(drawn, depth + 1)
  }

  private titleBetween(element: ts.JsxElement): Title {
    const said = this.words.inside(element)
    if (said !== null) return { kind: 'said', said }
    const shown = element.children.flatMap((child) =>
      ts.isJsxExpression(child) && child.expression ? [child.expression] : [],
    )
    if (shown.some((one) => this.words.isGiven(one))) return GIVEN
    return shown.length > 0 ? VARIES : NO_TITLE
  }

  private told(expression: ts.Expression): Title {
    const said = this.words.said(expression)
    if (said !== null) return { kind: 'said', said }
    return this.words.isGiven(expression) ? GIVEN : VARIES
  }

  /** The function behind a tag. */
  private drawnBy(element: Element): FunctionNode | null {
    const component = componentOf(element)
    const meaning = component === null ? null : meaningOf(this.project, component)
    return meaning?.kind === 'declared' && isFunctionNode(meaning.declared.node)
      ? meaning.declared.node
      : null
  }
}
