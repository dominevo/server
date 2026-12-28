/**
 * Reads the interface the way it is drawn: from the component of a page into everything it names, and
 * writes down on the page, tab or dialog it is in what a person finds there. Syntax only: nothing is run.
 */
import ts from 'typescript'
import { type ApiCall, apiCallOf, type MethodAccess } from './api.js'
import { Dialogs } from './dialogs.js'
import { ElementReader } from './elements.js'
import { ObjectReader } from './objects.js'
import {
  CONFIRM_CALLS,
  CONFIRM_HOOKS,
  CONFIRM_MEMBERS,
  isPress,
  READ_APART,
  SILENT_READS,
} from './primitives.js'
import type { Declared, SourceProject } from './project.js'
import { meaningOf, nameText, propertyOf } from './scope.js'
import { addAction, placeOf, type Surface, type UnknownFact } from './surfaces.js'
import {
  branchOf,
  type FunctionNode,
  isElement,
  isFunctionNode,
  ownerOf,
  ownNodes,
} from './syntax.js'
import { tabContent } from './tabs.js'
import type { Words } from './words.js'

export interface Context {
  readonly surface: Surface
  readonly label: string | null
  readonly distance: number
  readonly question: string | null
  /** Inside a field, or a table, that is written down already. */
  readonly inField: boolean
  readonly inLive: boolean
  /** In a wrapper around a dialog, before the dialog: the one that uses it has started it. */
  readonly wrapped: boolean
  /** Where a schema form comes from is being read. */
  readonly sources: Set<string> | null
}

export const contextOf = (surface: Surface): Context => ({
  surface,
  label: null,
  distance: 0,
  question: null,
  inField: false,
  inLive: false,
  wrapped: false,
  sources: null,
})

export interface WalkerInput {
  readonly project: SourceProject
  readonly words: Words
  readonly accessOf: MethodAccess
  readonly aliases: ReadonlyMap<string, ApiCall>
  /** Files a walk does not go into: the plain controls of the library, generated code. */
  readonly isClosed: (file: string) => boolean
}

interface Waiting {
  readonly node: ts.Node
  readonly context: Context
  /** Drawn only while the tab of this name is the chosen one. */
  readonly tab: string | null
}

export class Walker {
  readonly unknowns = new Map<string, UnknownFact>()
  private readonly files = new Set<string>()
  readonly dialogs: Dialogs
  readonly surfaces = new Set<Surface>()
  private readonly elements: ElementReader
  private readonly objects: ObjectReader
  private readonly seen = new Map<ts.Node, Set<string>>()
  /** Locals that nothing drawn names: they belong to whatever runs the function. */
  private readonly unnamed = new Set<ts.Node>()
  private readonly numbers = new Map<Surface, number>()
  private queue: Waiting[] = []
  private branches: Waiting[] = []
  /** Read last: a tab or a dialog that names one has it, and not the page the function is of. */
  private locals: Waiting[] = []

  constructor(readonly input: WalkerInput) {
    this.dialogs = new Dialogs(input.project, input.words)
    this.elements = new ElementReader(this)
    this.objects = new ObjectReader(input.project, input.words)
  }

  /** Whether anything read so far is in the file. */
  wasIn(file: string): boolean {
    return this.files.has(file)
  }

  /** Reads everything that starts at `node`, as part of `surface`. */
  read(node: ts.Node, surface: Surface): void {
    this.surfaces.add(surface)
    this.queue.push({ node, context: contextOf(surface), tab: null })
    while (this.queue.length + this.branches.length + this.locals.length > 0) {
      // A branch waits until the tabs it may be of are all known.
      if (this.queue.length === 0) {
        this.queue = this.branches.map((one) => ({ ...one, context: this.underTab(one) }))
        this.branches = []
      }
      const next = this.queue.shift()
      if (next !== undefined) this.walk(next.node, next.context)
      else this.left()
    }
  }

  private left(): void {
    const next = this.locals.shift()
    if (next === undefined) return
    const { node, context } = next
    if (this.seen.has(node) && !this.unnamed.has(node)) return
    this.unnamed.add(node)
    if (this.isNew(node, context)) this.walk(node, context)
  }

  private underTab({ context, tab }: Waiting): Context {
    if (tab === null) return context
    for (let at: Surface | null = context.surface; at !== null; at = at.parent) {
      const surface = at.tabs.get(tab)
      if (surface !== undefined) return { ...context, surface }
    }
    return context
  }

  later(node: ts.Node, context: Context, tab: string): void {
    this.branches.push({ node, context, tab })
  }

  unknown(node: ts.Node, what: string, surface: Surface): void {
    const where = placeOf(node)
    const key = `${where.file}:${where.line}:${what}`
    if (!this.unknowns.has(key)) {
      this.unknowns.set(key, { owner: ownerOf(node), what, where, surface })
    }
  }

  walk(node: ts.Node, context: Context): void {
    if (ts.isTypeNode(node) || ts.isImportDeclaration(node)) return
    if (ts.isIdentifier(node)) return this.follow(node, context)
    if (isElement(node)) return this.elements.element(node, context)
    if (ts.isCallExpression(node)) return this.call(node, context)
    if (isFunctionNode(node)) return this.function(node, context)
    if (ts.isObjectLiteralExpression(node)) return this.object(node, context)
    if (ts.isPropertyAccessExpression(node)) return this.walk(node.expression, context)
    if (ts.isVariableDeclaration(node)) {
      if (node.initializer) this.walk(node.initializer, context)
      return
    }
    const branch = branchOf(this.input.project, node)
    if (branch !== null) {
      this.later(branch.shown, context, branch.text)
      for (const rest of branch.rest) this.walk(rest, context)
      return
    }
    ts.forEachChild(node, (child) => this.walk(child, context))
  }

  /** From a name to what it stands for. */
  follow(name: ts.Identifier, context: Context): void {
    const meaning = meaningOf(this.input.project, name)
    if (meaning.kind !== 'declared') return
    const { declared, local } = meaning
    if (!local && READ_APART.has(declared.name)) return
    const alias = local ? undefined : this.input.aliases.get(declared.name)
    if (alias !== undefined) return this.asks(alias, name, context)
    this.enter(declared, local, { ...context, distance: context.distance + 1 })
  }

  enter(declared: Declared, local: boolean, context: Context): void {
    if (this.input.isClosed(declared.file) || !this.isNew(declared.node, context)) return
    this.files.add(declared.file)
    if (local) this.walk(declared.node, context)
    else this.queue.push({ node: declared.node, context, tab: null })
  }

  private isNew(node: ts.Node, context: Context): boolean {
    const { surface, label, question, inField, inLive, wrapped, sources } = context
    const number = this.numbers.get(surface) ?? this.numbers.size
    this.numbers.set(surface, number)
    const key = [number, label, question, inField, inLive, wrapped, sources !== null].join('|')
    const keys = this.seen.get(node) ?? new Set<string>()
    if (keys.has(key)) return false
    this.seen.set(node, keys.add(key))
    return true
  }

  asks(call: ApiCall, node: ts.Node, context: Context): void {
    const { surface, label, distance, question } = context
    if (context.sources !== null && !call.changes) context.sources.add(call.method)
    if (call.changes) addAction(surface, call, { label, distance, question }, placeOf(node))
    else if (!SILENT_READS.has(call.method) && !surface.data.has(call.method))
      surface.data.set(call.method, placeOf(node))
  }

  private call(node: ts.CallExpression, context: Context): void {
    const { project, accessOf } = this.input
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) return this.imported(node, context)
    this.elements.drawn(node, context)
    const api = apiCallOf(project, node, accessOf)
    if (api.kind === 'call') this.asks(api.call, node, context)
    if (api.kind === 'unread' && !this.isMadeHere(node.expression)) {
      this.unknown(node, `a call that cannot be read: ${brief(node.expression)}`, context.surface)
    }
    this.walk(node.expression, context)
    const name = ts.isPropertyAccessExpression(node.expression)
      ? node.expression.name.text
      : node.expression.getText()
    const asksFirst =
      CONFIRM_CALLS.has(name) ||
      (CONFIRM_MEMBERS.has(name) && ts.isPropertyAccessExpression(node.expression))
    for (const argument of node.arguments) {
      this.walk(argument, asksFirst ? this.asking(argument, context) : context)
    }
  }

  /** Called on a value of the same function, which is read by itself. */
  private isMadeHere(callee: ts.Expression): boolean {
    let root: ts.Expression = callee
    while (ts.isPropertyAccessExpression(root) || ts.isNonNullExpression(root))
      root = root.expression
    return (
      ts.isIdentifier(root) &&
      root !== callee &&
      meaningOf(this.input.project, root).kind === 'declared'
    )
  }

  /** The context of what happens after a question, with the title of the question. */
  asking(question: ts.Node, context: Context): Context {
    const title = ts.isObjectLiteralExpression(question) ? propertyOf(question, 'title') : null
    const said = title === null ? null : this.input.words.said(title)
    return { ...context, question: context.question || (said?.text ?? '') }
  }

  /** `import('./pages/Home').then((m) => ({ default: m.HomePage }))` */
  private imported(node: ts.CallExpression, context: Context): void {
    const [specifier] = node.arguments
    const file =
      specifier !== undefined && ts.isStringLiteral(specifier)
        ? this.input.project.resolve(node.getSourceFile().fileName, specifier.text)
        : null
    if (file === null) return
    const then = ts.isPropertyAccessExpression(node.parent) ? node.parent.parent : null
    const names: string[] = []
    if (then !== null && ts.isCallExpression(then)) {
      const module = parameterOf(then.arguments[0])
      ownAndNested(then.arguments[0], (one) => {
        if (ts.isPropertyAccessExpression(one) && one.expression.getText() === module) {
          names.push(one.name.text)
        }
      })
    }
    for (const name of names.length > 0 ? names : ['default']) {
      const declared = this.input.project.lookup(file, name)
      if (declared !== null) this.enter(declared, false, context)
    }
  }

  private function(node: FunctionNode, outer: Context): void {
    if (node.body === undefined) return
    const own = this.dialogs.ownOf(node)
    const inside = own === null ? outer : this.elements.enterOwn(own, outer)
    // The dialog is read already, for another page that opens it.
    if (inside === null) return
    for (const parameter of node.parameters) {
      if (parameter.initializer) this.walk(parameter.initializer, inside)
    }
    const question = inside.question === null ? this.questionIn(node) : null
    const context = question === null ? inside : { ...inside, question }
    if (!ts.isBlock(node.body)) return this.walk(node.body, context)
    const locals: ts.Node[] = []
    for (const statement of node.body.statements) {
      if (ts.isVariableStatement(statement)) {
        for (const { initializer } of statement.declarationList.declarations) {
          if (initializer) locals.push(initializer)
        }
      } else if (ts.isFunctionDeclaration(statement)) locals.push(statement)
      else this.walk(statement, context)
    }
    for (const local of locals) this.locals.push({ node: local, context, tab: null })
  }

  /** The title of the question a function asks before it goes on; `null` when it asks none. */
  private questionIn(node: FunctionNode): string | null {
    let question: string | null = null
    if (node.body === undefined) return null
    ownNodes(node.body, (one) => {
      if (question !== null || !ts.isCallExpression(one) || !ts.isIdentifier(one.expression)) return
      const meaning = meaningOf(this.input.project, one.expression)
      const made = meaning.kind === 'declared' ? meaning.declared.node : null
      if (made === null || !ts.isCallExpression(made)) return
      if (!CONFIRM_HOOKS.has(made.expression.getText())) return
      const [asked] = one.arguments
      const title = asked && ts.isObjectLiteralExpression(asked) ? propertyOf(asked, 'title') : null
      question = (title === null ? null : this.input.words.said(title)?.text) ?? ''
    })
    return question
  }

  /** An item of a menu or a row of actions: `{ label, onClick }`. */
  private object(node: ts.ObjectLiteralExpression, context: Context): void {
    const tab = tabContent(this.input.project, node)
    const label = propertyOf(node, 'label') ?? propertyOf(node, 'title')
    const said = label === null ? null : this.input.words.said(label)
    this.objects.read(node, context.surface)
    const confirm = propertyOf(node, 'confirm')
    const asking = confirm === null ? context : this.asking(confirm, context)
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) this.walk(property.expression, context)
      if (ts.isShorthandPropertyAssignment(property)) this.follow(property.name, context)
      if (ts.isMethodDeclaration(property) && property.body) this.walk(property.body, context)
      if (!ts.isPropertyAssignment(property)) continue
      const name = nameText(property.name) ?? ''
      if (tab !== null && tab.content === property.initializer) {
        this.later(tab.content, context, tab.id)
        continue
      }
      const presses = said !== null && isPress(name)
      if (presses) context.surface.controls.add(said.text)
      const own = presses ? { ...asking, label: said.text, distance: 0 } : context
      this.walk(property.initializer, CONFIRM_MEMBERS.has(name) ? asking : own)
    }
  }
}

const brief = (node: ts.Node): string => node.getText().replaceAll(/\s+/g, ' ').slice(0, 80)

function parameterOf(node: ts.Expression | undefined): string {
  return node !== undefined && isFunctionNode(node)
    ? (node.parameters[0]?.name.getText() ?? '')
    : ''
}

function ownAndNested(node: ts.Node | undefined, visit: (one: ts.Node) => void): void {
  if (node === undefined) return
  visit(node)
  ts.forEachChild(node, (child) => ownAndNested(child, visit))
}
