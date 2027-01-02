/**
 * The names a hub app's bundle takes from its engine, and which of them a phone's engine lacks.
 *
 * A bundle is one function body (`require`, `module`, `exports` are its arguments): every other
 * name it uses without declaring is asked of the engine when the line runs. In a browser `crypto`
 * or `document` is there; on a phone the same line throws and the app's page closes. A use is let
 * through only where the code itself asks first: under `typeof name`, inside an `if`, a `?:` or a
 * `&&` / `||` / `??` whose test does, or after an `if` that asks and leaves (`return`, `throw`).
 * Anything else is reported, with how many times.
 */
import { type NodePath, parseSync, traverse, type types } from '@babel/core'
import { PHONE_ENGINE, type PhoneEngine } from './phone-engine.js'

export interface MissingGlobal {
  /** The global, or `Intl.<part>`. */
  readonly name: string
  /** The uses nothing asks about first. */
  readonly uses: number
}

/** What the viewer passes the body, and what every function has. */
const GIVEN: ReadonlySet<string> = new Set([
  'require',
  'module',
  'exports',
  'arguments',
  'undefined',
])
const OPEN = 'function __app(require,module,exports){'
const CLOSE = '\n}'

type Span = Pick<types.Node, 'start' | 'end'>

function testOf(path: NodePath): Span | null {
  if (path.isIfStatement() || path.isConditionalExpression()) return path.node.test
  return path.isLogicalExpression() ? path.node.left : null
}

const textOf = (span: Span, whole: string): string =>
  typeof span.start === 'number' && typeof span.end === 'number'
    ? whole.slice(span.start, span.end)
    : ''

/** The statement, or the last one of its block, leaves the function. */
function leaves(statement: types.Statement): boolean {
  if (statement.type === 'ReturnStatement' || statement.type === 'ThrowStatement') return true
  const last = statement.type === 'BlockStatement' ? statement.body.at(-1) : undefined
  return last !== undefined && leaves(last)
}

/** A statement before this one, in the same block, asks and leaves where the answer is no. */
function isAskedBefore(path: NodePath, question: string, whole: string): boolean {
  if (!path.isStatement() || !path.inList) return false
  return path
    .getAllPrevSiblings()
    .some(
      (before) =>
        before.isIfStatement() &&
        leaves(before.node.consequent) &&
        textOf(before.node.test, whole).includes(question),
    )
}

/** The code asks whether the name is there before it uses it here. */
function isAsked(path: NodePath, question: string, whole: string): boolean {
  if (path.parentPath?.isUnaryExpression({ operator: 'typeof' }) === true) return true
  return (
    path.findParent((above) => {
      const test = testOf(above)
      if (test !== null && textOf(test, whole).includes(question)) return true
      return isAskedBefore(above, question, whole)
    }) !== null
  )
}

/** The globals a bundle uses unasked that `engine` does not have, by name. */
export function missingGlobalsOf(
  source: string,
  engine: PhoneEngine = PHONE_ENGINE,
): readonly MissingGlobal[] {
  const whole = `${OPEN}${source}${CLOSE}`
  const ast = parseSync(whole, { babelrc: false, configFile: false, sourceType: 'script' })
  if (ast === null) throw new Error('the bundle could not be read as a script')
  const uses = new Map<string, number>()
  const count = (name: string): void => void uses.set(name, (uses.get(name) ?? 0) + 1)
  const free = (path: NodePath<types.Identifier>): boolean =>
    !path.scope.hasBinding(path.node.name, { noGlobals: true })
  traverse(ast, {
    Identifier(path) {
      const { name } = path.node
      // Asked first: the other question narrows the path away.
      const written = path.key === 'left' && path.parentPath.isAssignmentExpression()
      const used = written || path.isReferencedIdentifier()
      if (!used || GIVEN.has(name) || engine.globals.has(name) || !free(path)) return
      if (!isAsked(path, `typeof ${name}`, whole)) count(name)
    },
    MemberExpression(path) {
      const object = path.get('object')
      const { property, computed } = path.node
      if (!object.isIdentifier({ name: 'Intl' }) || !free(object)) return
      if (computed || property.type !== 'Identifier' || engine.intl.has(property.name)) return
      const name = `Intl.${property.name}`
      if (!isAsked(path, name, whole)) count(name)
    },
  })
  return [...uses]
    .map(([name, count]) => ({ name, uses: count }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
