/** Which method of the API a call asks, in every way the interface writes one. */
import ts from 'typescript'
import type { SourceProject } from './project.js'
import { bare, propertyOf, settle, textOf } from './scope.js'

export interface ApiCall {
  /** `deviceManager.remove`; for an action of an addon, `addons.custom:start`. */
  readonly method: string
  readonly changes: boolean
}

/** `view` or what else the method does, for every method of a capability. */
export type MethodAccess = (method: string) => string | null

const READS: ReadonlySet<string> = new Set([
  'useQuery',
  'useInfiniteQuery',
  'useSubscription',
  'useQueries',
  'useSuspenseQuery',
  'query',
  'subscribe',
])
const WRITES: ReadonlySet<string> = new Set(['useMutation', 'mutate', 'mutateAsync'])
const CLIENT = /^(trpc|trpcClient|client|api|system)$/

/** `a.b?.c` as `['a', 'b', 'c']`; `useX().b` as `['', 'b']`. */
export function namesOf(expression: ts.Expression): readonly string[] {
  const node = bare(expression)
  if (ts.isIdentifier(node)) return [node.text]
  if (ts.isPropertyAccessExpression(node)) return [...namesOf(node.expression), node.name.text]
  return ['']
}

/** `useDeviceManagerRemove` and the method it is the short name of, from the generated file. */
export function hookAliases(source: ts.SourceFile | null): ReadonlyMap<string, ApiCall> {
  const aliases = new Map<string, ApiCall>()
  for (const statement of source?.statements ?? []) {
    if (!ts.isVariableStatement(statement)) continue
    for (const { name, type } of statement.declarationList.declarations) {
      if (!ts.isIdentifier(name) || type === undefined || !ts.isTypeQueryNode(type)) continue
      const [method, call] = splitCall(type.exprName.getText().split('.'))
      if (method !== null && call !== null)
        aliases.set(name.text, { method, changes: WRITES.has(call) })
    }
  }
  return aliases
}

/** `[…, 'deviceManager', 'remove', 'mutate']` as `deviceManager.remove` and `mutate`. */
function splitCall(names: readonly string[]): readonly [string | null, string | null] {
  const call = names.at(-1) ?? ''
  if (!READS.has(call) && !WRITES.has(call)) return [null, null]
  const [router, method] = names.slice(-3, -1)
  return names.length < 4 || !router || !method ? [null, call] : [`${router}.${method}`, call]
}

export type ApiAnswer =
  | { readonly kind: 'call'; readonly call: ApiCall }
  /** Written like a call of the API, and not one that can be read. */
  | { readonly kind: 'unread' }
  | { readonly kind: 'none' }

const NONE: ApiAnswer = { kind: 'none' }

export function apiCallOf(
  project: SourceProject,
  node: ts.CallExpression,
  accessOf: MethodAccess,
): ApiAnswer {
  if (node.expression.getText() === 'fetch') return fetched(project, node)
  const names = namesOf(node.expression)
  if (names.length < 3) return NONE
  const [method, call] = splitCall(names)
  if (method !== null && call !== null) {
    const known = accessOf(method) !== null || names.some((name) => CLIENT.test(name))
    if (!known) return { kind: 'unread' }
    return answer(named(project, node, method), WRITES.has(call))
  }
  const direct = names.slice(-2).join('.')
  const access = accessOf(direct)
  return access === null ? NONE : answer(named(project, node, direct), access !== 'view')
}

const answer = (method: string, changes: boolean): ApiAnswer => ({
  kind: 'call',
  call: { method, changes },
})

/** An addon's own actions all go through one method: the name of the action is in the argument. */
function named(project: SourceProject, node: ts.CallExpression, method: string): string {
  if (method !== 'addons.custom') return method
  const input = node.arguments[0] === undefined ? null : settle(project, node.arguments[0])
  const action = input && ts.isObjectLiteralExpression(input) ? propertyOf(input, 'action') : null
  const name = action === null ? null : textOf(project, action)
  return name === null ? method : `${method}:${name}`
}

function fetched(project: SourceProject, node: ts.CallExpression): ApiAnswer {
  const [address, options] = node.arguments
  const url = address === undefined ? null : addressOf(project, address)
  if (url === null) return { kind: 'unread' }
  const given = options === undefined ? null : settle(project, options)
  const verb = given && ts.isObjectLiteralExpression(given) ? propertyOf(given, 'method') : null
  const method = verb === null ? 'GET' : (textOf(project, verb) ?? 'GET')
  return answer(`http ${url}`, method !== 'GET')
}

/** `hubPath(`/api/x/${id}`)` as `/api/x/…`. */
function addressOf(project: SourceProject, expression: ts.Expression): string | null {
  const node = settle(project, expression)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isTemplateExpression(node)) {
    const text =
      node.head.text + node.templateSpans.map(({ literal }) => `…${literal.text}`).join('')
    return text.includes('/') ? text : null
  }
  const first = ts.isCallExpression(node) ? node.arguments[0] : undefined
  return first === undefined ? null : addressOf(project, first)
}
