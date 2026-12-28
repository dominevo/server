/** The addresses of the interface: each page, what it asks for before it opens, and the frame around them. */
import ts from 'typescript'
import { GUARD_TAGS } from './primitives.js'
import type { SourceProject } from './project.js'
import { meaningOf, settle, textOf } from './scope.js'
import {
  attributeValue,
  attributesOf,
  componentOf,
  type Element,
  isElement,
  tagOf,
} from './syntax.js'

export interface FoundRoute {
  readonly path: string
  readonly element: ts.Expression
  /** The component of the page, under its guards. */
  readonly component: string
  /** What the component is declared as: two addresses with the same one are one page. */
  readonly declared: ts.Node | null
  readonly shownWhen: readonly string[]
}

export interface FoundRoutes {
  readonly routes: readonly FoundRoute[]
  /** Elements drawn around groups of pages. */
  readonly frames: readonly ts.Expression[]
  readonly unread: readonly ts.Node[]
}

/** The capability a page needs, by its address. */
export type NeededCapability = Readonly<Record<string, string>>

export const ADMIN_ONLY = 'the person is an administrator'
export const SIGNED_IN = 'the person is signed in'
export const needs = (capability: string): string =>
  `an installed addon provides "${capability}" (without one the page says so)`

interface Around {
  readonly prefix: string
  readonly shownWhen: readonly string[]
}

export function readRoutes(
  project: SourceProject,
  start: ts.Node,
  needed: NeededCapability,
): FoundRoutes {
  const routes: FoundRoute[] = []
  const frames: ts.Expression[] = []
  const unread: ts.Node[] = []

  const read = (node: ts.Node, around: Around): void => {
    if (ts.isJsxExpression(node)) {
      if (node.expression) read(settle(project, node.expression), around)
      return
    }
    if (!isElement(node) || tagOf(node).getText() !== 'Route') {
      ts.forEachChild(node, (child) => read(child, around))
      return
    }
    const element = attributeValue(node, 'element')
    const guard = element === null ? NOT_GUARDED : guardsOf(project, element, needed)
    const shownWhen = [...new Set([...around.shownWhen, ...guard.shownWhen])]
    const written = attributeValue(node, 'path')
    const path = written === null ? null : textOf(project, written)
    const isIndex = attributesOf(node).some((one) => one.name?.getText() === 'index')
    if (written !== null && path === null) unread.push(node)
    else if (element !== null && (path !== null || isIndex)) {
      routes.push({
        path: join(around.prefix, path ?? ''),
        element,
        component: guard.page === null ? 'Page' : tagOf(guard.page).getText(),
        declared: guard.page === null ? null : declaredBy(project, guard.page),
        shownWhen: simplest(shownWhen),
      })
    } else if (element !== null) frames.push(element)
    if (!ts.isJsxElement(node)) return
    const below = { prefix: join(around.prefix, path ?? ''), shownWhen }
    for (const child of node.children) read(child, below)
  }

  for (const group of routeGroups(start)) read(group, { prefix: '', shownWhen: [] })
  return { routes, frames, unread }
}

/** An administrator is signed in: saying both says nothing more. */
const simplest = (shownWhen: readonly string[]): readonly string[] =>
  shownWhen.includes(ADMIN_ONLY) ? shownWhen.filter((one) => one !== SIGNED_IN) : shownWhen

const join = (prefix: string, path: string): string =>
  path.startsWith('/') ? path : `${prefix.replace(/\/$/, '')}/${path}`

function routeGroups(start: ts.Node): readonly ts.Node[] {
  const found: ts.Node[] = []
  const look = (node: ts.Node): void => {
    if (isElement(node) && tagOf(node).getText() === 'Routes') found.push(...childrenOf(node))
    else ts.forEachChild(node, look)
  }
  look(start)
  return found
}

const childrenOf = (node: Element): readonly ts.Node[] =>
  ts.isJsxElement(node) ? node.children : []

interface Guarded {
  readonly page: Element | null
  readonly shownWhen: readonly string[]
}
const NOT_GUARDED: Guarded = { page: null, shownWhen: [] }

/** Through `<ProtectedRoute requireAdmin>` and the like, down to the page. */
function guardsOf(
  project: SourceProject,
  expression: ts.Expression,
  needed: NeededCapability,
): Guarded {
  const node = settle(project, expression)
  if (!isElement(node)) return NOT_GUARDED
  const tag = tagOf(node).getText()
  if (!GUARD_TAGS.has(tag)) return { page: node, shownWhen: [] }
  const child = childrenOf(node).find((one): one is Element => isElement(one))
  const inside = child === undefined ? NOT_GUARDED : guardsOf(project, child, needed)
  return {
    page: inside.page,
    shownWhen: [...askedBy(project, node, tag, needed), ...inside.shownWhen],
  }
}

function askedBy(
  project: SourceProject,
  node: Element,
  tag: string,
  needed: NeededCapability,
): readonly string[] {
  if (tag === 'ProtectedRoute') {
    const admin = attributesOf(node).some((one) => one.name?.getText() === 'requireAdmin')
    return [admin ? ADMIN_ONLY : SIGNED_IN]
  }
  const path = attributeValue(node, 'path')
  const capability = path === null ? undefined : needed[textOf(project, path) ?? '']
  return [needs(capability ?? 'something the code does not say')]
}

function declaredBy(project: SourceProject, element: Element): ts.Node | null {
  const component = componentOf(element)
  const meaning = component === null ? null : meaningOf(project, component)
  return meaning?.kind === 'declared' ? meaning.declared.node : null
}
