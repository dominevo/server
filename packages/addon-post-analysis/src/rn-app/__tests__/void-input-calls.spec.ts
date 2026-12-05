import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A hub method whose input is `void` refuses `{}` ("expected void, received
 * object"), so the app must call it with no input. The void methods come from
 * the generated API reference (capability routers) and from the core routers'
 * source (`<name>.router.ts`, `name: xProcedure.input(z.void())`), which that
 * reference does not list. An addon-routed call (`{ addonId }`) is the
 * collection-cap pin, not an input, and is allowed.
 */
const REPO = resolve(__dirname, '../../../../..')
const RN_APP = resolve(__dirname, '..')
const CALL = /client\.(?:query|mutate)\(\s*'([A-Za-z]+)',\s*'([A-Za-z]+)'\s*,\s*(\{[^}]*\})/g
const ROW = /^\| \w+ \| `([A-Za-z]+\.[A-Za-z]+)` \| (?:query|mutation) \| \w+ \| `void` \|/

const CORE_ROUTERS = join(REPO, 'server/backend/src/api/core')
const CORE_VOID = /^\s+(\w+): \w+Procedure\s*\n\s*\.input\(z\.void\(\)\)/gm

function camel(kebab: string): string {
  return kebab.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())
}

function coreVoidMethods(): readonly string[] {
  return readdirSync(CORE_ROUTERS)
    .filter((name) => name.endsWith('.router.ts'))
    .flatMap((name) => {
      const router = camel(name.slice(0, -'.router.ts'.length))
      const text = readFileSync(join(CORE_ROUTERS, name), 'utf8')
      return [...text.matchAll(CORE_VOID)].map((m) => `${router}.${m[1]}`)
    })
}

function voidMethods(): ReadonlySet<string> {
  const api = readFileSync(join(REPO, 'docs/reference/api.md'), 'utf8')
  const capVoids = api.split('\n').flatMap((line) => {
    const m = ROW.exec(line)
    return m?.[1] ? [m[1]] : []
  })
  return new Set([...capVoids, ...coreVoidMethods()])
}

function sources(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === '__tests__' || name === 'node_modules') return []
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

describe('rn-app calls to void hub methods', () => {
  it('knows the void methods', () => {
    expect(voidMethods().has('auth.me')).toBe(true)
    expect(voidMethods().has('addons.listPackages')).toBe(true)
  })

  it('passes no input to a void method', () => {
    const voids = voidMethods()
    const offenders = sources(RN_APP).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(CALL)].flatMap((m) => {
        const method = `${m[1]}.${m[2]}`
        const arg = (m[3] ?? '').replace(/\s/g, '')
        if (!voids.has(method) || arg === '{addonId}') return []
        return [`${file.slice(RN_APP.length + 1)}: ${method} ${m[3]}`]
      }),
    )
    expect(offenders).toEqual([])
  })
})
