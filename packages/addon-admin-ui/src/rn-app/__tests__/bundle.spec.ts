/**
 * The BUILT bundle: it leads to no web page library and no page of the admin UI, asks the host only for
 * modules the host has, and evaluates as the viewer evaluates it.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as ReactQuery from '@tanstack/react-query'
import * as React from 'react'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as LinearGradient from './host-stubs/expo-linear-gradient'
import * as ReactNative from './host-stubs/react-native'
import * as ReactNativeSvg from './host-stubs/react-native-svg'
import * as ViewerKit from './host-stubs/viewer-kit'

const root = resolve(import.meta.dirname, '..', '..', '..', '..', '..')
const out = mkdtempSync(join(tmpdir(), 'dash-app-'))
const TARGETS = ['native', 'web'] as const
const TSX = join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

/** Asked of the builder in its own process: it is Node code, and this spec is typed for a browser. */
function hostModules(): readonly string[] {
  const script = `import { RN_PLUGIN_HOST_MODULES } from './packages/develop/src/rn-plugin/build.ts'
process.stdout.write(JSON.stringify(RN_PLUGIN_HOST_MODULES))`
  const listed: unknown = JSON.parse(
    execFileSync(process.execPath, [TSX, '-e', script], { cwd: root, encoding: 'utf8' }),
  )
  return Array.isArray(listed) ? listed.filter((id): id is string => typeof id === 'string') : []
}

/** The flags the package's own build passes: the bundle judged here is the one that ships. */
const FLAGS: readonly string[] =
  /build-rn-plugin\.ts src\/rn-app\/index\.tsx dist\/rn-app((?: --[\w-]+)*)/
    .exec(readFileSync(join(root, 'packages', 'addon-admin-ui', 'package.json'), 'utf8'))?.[1]
    ?.trim()
    .split(' ')
    .filter((flag) => flag !== '') ?? []

function build(entry: string, into: string): void {
  const builder = join(root, 'scripts', 'build-rn-plugin.ts')
  execFileSync(process.execPath, [TSX, builder, entry, into, ...FLAGS], {
    cwd: root,
    stdio: 'pipe',
  })
}

beforeAll(() => build(join(import.meta.dirname, '..', 'index.tsx'), out), 120_000)
afterAll(() => rmSync(out, { recursive: true, force: true }))

const source = (target: string): string => readFileSync(join(out, `index.${target}.js`), 'utf8')

describe.each(TARGETS)('the %s bundle', (target) => {
  it('requires only what the host provides', () => {
    const asked = new Set([...source(target).matchAll(/\brequire\("([^"]+)"\)/g)].map((m) => m[1]))
    const provided = hostModules()
    expect([...asked].filter((id) => !provided.includes(id ?? ''))).toEqual([])
    expect(asked).toContain('@dominevo/viewer-kit')
  })

  it('carries no web page library and no page of the admin UI', () => {
    const code = source(target)
    for (const id of ['react-dom', '@dominevo/ui-library', 'react-router', 'react-i18next']) {
      expect(code, id).not.toContain(`"${id}`)
    }
    // Words the web page draws and the app does not: the admin catalogue is not in here.
    expect(code).not.toContain('dashboards.emptyPage')
    expect(code).not.toMatch(/\bdocument\.(?:createElement|getElementById|addEventListener)\b/)
    expect(statSync(join(out, `index.${target}.js`)).size).toBeLessThan(MAX_BYTES)
  })

  // Their schemas are most of what those two weigh, and the app reads one list of the first.
  it('carries neither the device manager nor the analytics capability', () => {
    const code = source(target)
    for (const name of ['deviceManagerCapability', 'pipelineAnalyticsCapability']) {
      expect(code, name).not.toContain(name)
    }
  })

  // The app speaks to the hub and reads no message of zod's: its other languages were a fifth of it.
  it('carries no language of zod but English', () => {
    const code = source(target)
    expect(code).toContain('en_default')
    // Not `it_default`: that is the app's own Italian catalogue.
    for (const other of ['he_default', 'ru_default', 'fr_default']) {
      expect(code, other).not.toContain(other)
    }
  })

  it('carries none of the fixtures of the tiles', () => {
    const code = source(target)
    // Words only the fixtures say, and the screen that shows them.
    for (const mark of ['Evening music', 'Musica della sera', 'fixture-', 'FixtureScreen']) {
      expect(code, mark).not.toContain(mark)
    }
  })

  it('gives the viewer a component and the host API it needs', () => {
    const modules: Readonly<Record<string, unknown>> = {
      react: React,
      'react-native': { ...ReactNative, __esModule: true },
      '@tanstack/react-query': ReactQuery,
      '@dominevo/viewer-kit': { ...ViewerKit, __esModule: true },
      'react-native-svg': { ...ReactNativeSvg, __esModule: true },
      'expo-linear-gradient': { ...LinearGradient, __esModule: true },
    }
    const hostRequire = (id: string): unknown => {
      if (!(id in modules)) throw new Error(`module ${id} is not provided by this app`)
      return modules[id]
    }
    const module: { exports: { default?: unknown; hostApi?: unknown } } = { exports: {} }
    new Function('require', 'module', 'exports', source(target))(
      hostRequire,
      module,
      module.exports,
    )
    expect(module.exports.hostApi).toBe(37)
    expect(typeof module.exports.default).toBe('function')
  })
})

/** The tiles are not on a page yet: they are built by themselves, so the host is known to hold them. */
describe('the tiles, built on their own', () => {
  const tiles = mkdtempSync(join(tmpdir(), 'dash-tiles-'))
  beforeAll(() => {
    build(join(import.meta.dirname, '..', 'tiles', '__fixtures__', 'FixtureScreen.tsx'), tiles)
  }, 120_000)
  afterAll(() => rmSync(tiles, { recursive: true, force: true }))

  it.each(TARGETS)('ask the %s host only for modules it has', (target) => {
    const code = readFileSync(join(tiles, `index.${target}.js`), 'utf8')
    const asked = new Set([...code.matchAll(/\brequire\("([^"]+)"\)/g)].map((m) => m[1]))
    const provided = hostModules()
    expect([...asked].filter((id) => !provided.includes(id ?? ''))).toEqual([])
    expect(asked).toContain('react-native-svg')
  })
})

/**
 * The phone downloads and compiles this: a growth past it is a decision, not an accident.
 * 1,080,000 -> 1,100,000 (planning#1667): the tiles of what needs a hand and of the system filled
 * the old bound to 999 bytes, and a mark "replaced" that is kept per hub and gives up after a while
 * (1,081,809 measured) does not fit in them. The room left is for fixes, not for a third tile.
 */
const MAX_BYTES = 1_100_000
