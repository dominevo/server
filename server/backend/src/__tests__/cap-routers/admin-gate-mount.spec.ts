/**
 * `METHOD_ACCESS_MAP[path].adminGate` says which routes stand behind the admin gate, and a
 * person's token is minted on that word (planning#1544, D1240). Proved here for EVERY method
 * against the routers the hub builds and against the generated router file.
 *
 * Disarm: emit `adminGate` from `role === 'admin'` in `generate-method-access-map.ts` and the
 * admin methods mounted `protected` (hundreds) fail here.
 */
import { readFileSync } from 'node:fs'
import { buildCapRouters, type CapRouterServices } from '@dominevo/server/system'
import { ALL_CAPABILITY_DEFINITIONS, METHOD_ACCESS_MAP, resolveCapMount } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createCapRouterPrimitives } from '../../api/trpc/cap-router-runtime.js'
import { procedureTierOf } from '../../api/trpc/trpc.middleware.js'

const refuse = (): never => {
  throw new Error('this spec calls no procedure')
}
const SERVICES: CapRouterServices = {
  getLocalProvider: () => null,
  remoteProxy: () => null,
  noProvider: refuse,
  noNodeRouting: refuse,
  badRequest: refuse,
}

function prop(value: unknown, key: string): unknown {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
    ? Reflect.get(value, key)
    : undefined
}

/** `router.method` → is it mounted behind the admin gate, in the routers the hub serves. */
function runtimeMounts(): ReadonlyMap<string, boolean> {
  const out = new Map<string, boolean>()
  for (const [name, router] of Object.entries(
    buildCapRouters(createCapRouterPrimitives(), SERVICES),
  )) {
    const procedures = prop(prop(router, '_def'), 'procedures')
    if (typeof procedures !== 'object' || procedures === null) continue
    for (const [method, procedure] of Object.entries(procedures)) {
      const middlewares = prop(prop(procedure, '_def'), 'middlewares')
      if (!Array.isArray(middlewares)) throw new Error(`${name}.${method} has no middlewares`)
      out.set(`${name}.${method}`, procedureTierOf(middlewares) === 'admin')
    }
  }
  return out
}

/** The same, read from the text codegen writes. */
function generatedMounts(): ReadonlyMap<string, boolean> {
  const text = readFileSync(
    new URL('../../api/trpc/generated-cap-routers.ts', import.meta.url),
    'utf8',
  )
  const out = new Map<string, boolean>()
  let router = ''
  for (const line of text.split('\n')) {
    const opened = /^export function createCapRouter_(\w+)\(/.exec(line)
    if (opened?.[1] !== undefined) router = opened[1]
    const method = /^ {4}(\w+): (public|protected|admin)Procedure\b/.exec(line)
    if (method?.[1] !== undefined) out.set(`${router}.${method[1]}`, method[2] === 'admin')
  }
  return out
}

const PATHS = Object.keys(METHOD_ACCESS_MAP)
/** Caps the hub mounts on no route: no token reaches them, so there is no gate to compare. */
const UNROUTED: ReadonlySet<string> = new Set(
  ALL_CAPABILITY_DEFINITIONS.filter((def) => resolveCapMount(def).kind === 'skip').map(
    (def) => def.name,
  ),
)

describe.each([
  ['the routers the hub builds', runtimeMounts, UNROUTED],
  ['the generated router file', generatedMounts, new Set<string>()],
])('adminGate equals the mount in %s', (_what, read, unrouted) => {
  const mounts = read()
  const routed = PATHS.filter((path) => !unrouted.has(METHOD_ACCESS_MAP[path]?.capName ?? ''))

  it('for every method of the map', () => {
    expect(routed.filter((path) => !mounts.has(path))).toEqual([])
    const wrong = routed.filter((path) => METHOD_ACCESS_MAP[path]?.adminGate !== mounts.get(path))
    expect(wrong).toEqual([])
  })

  it('and the map misses no admin-gated route', () => {
    expect([...mounts.keys()].filter((path) => METHOD_ACCESS_MAP[path] === undefined)).toEqual([])
  })
})

it('role admin is not the gate: some admin methods are mounted protected', () => {
  const open = PATHS.filter(
    (path) => METHOD_ACCESS_MAP[path]?.role === 'admin' && !METHOD_ACCESS_MAP[path].adminGate,
  )
  expect(open.length).toBeGreaterThan(0)
})
