// @vitest-environment jsdom
/**
 * The BUILT bundles, evaluated the way the viewer evaluates them: a function body over the host's `require`.
 *
 * The specs that import the source cannot see what the build does to it: a module the host does not give, a syntax the
 * phone's engine does not read, an export the kit of an older viewer does not have.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import * as React from 'react'
import * as JsxRuntime from 'react/jsx-runtime'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE } from '../markup/__tests__/fixture.js'
import * as ExpoImage from './host-stubs/expo-image.js'
import * as LinearGradient from './host-stubs/expo-linear-gradient.js'
import { host, kit, reactNative, resetHost } from './host-stubs/fake-host.js'
import * as SafeArea from './host-stubs/safe-area-context.js'

const root = resolve(import.meta.dirname, '..', '..', '..', '..', '..')
const out = mkdtempSync(join(tmpdir(), 'chat-bundle-'))

beforeAll(() => {
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      join(root, 'scripts', 'build-rn-plugin.ts'),
      join(import.meta.dirname, '..', 'index.tsx'),
      out,
    ],
    { cwd: root, stdio: 'pipe' },
  )
}, 120_000)
afterAll(() => rmSync(out, { recursive: true, force: true }))
beforeEach(() => {
  resetHost()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** The host's module, writing down what the bundle reads of it. A read of what is not there is refused by name. */
function watched(name: string, module: object, read: Set<string>): object {
  const flagged = { ...module, __esModule: true }
  return new Proxy(flagged, {
    get: (target, key, receiver) => {
      if (typeof key === 'string' && key !== 'default') {
        read.add(`${name}.${key}`)
        if (!(key in target)) throw new Error(`${name} has no ${key}`)
      }
      return Reflect.get(target, key, receiver)
    },
  })
}

interface PluginModule {
  exports: { default?: React.ComponentType }
}

function evaluate(source: string, read: Set<string>): React.ComponentType {
  const modules: Readonly<Record<string, unknown>> = {
    react: React,
    'react/jsx-runtime': JsxRuntime,
    'react-native': watched('react-native', reactNative, read),
    'react-native-safe-area-context': watched('safe-area', SafeArea, read),
    '@dominevo/viewer-kit': watched('kit', kit, read),
    'expo-image': watched('expo-image', ExpoImage, read),
    'expo-linear-gradient': watched('expo-linear-gradient', LinearGradient, read),
  }
  const hostRequire = (id: string): unknown => {
    if (!(id in modules)) throw new Error(`module ${id} is not provided by this app`)
    return modules[id]
  }
  const module: PluginModule = { exports: {} }
  new Function('require', 'module', 'exports', source)(hostRequire, module, module.exports)
  if (module.exports.default === undefined) throw new Error('the bundle has no app')
  return module.exports.default
}

describe.each(['native', 'web'])('the %s bundle on the host', (target) => {
  it('draws an answer in Markdown with what the host has, and never reaches for a picture', async () => {
    const read = new Set<string>()
    const App = evaluate(readFileSync(join(out, `index.${target}.js`), 'utf8'), read)
    const view = render(React.createElement(App))
    fireEvent.change(view.getByTestId('chat-input'), { target: { value: 'ciao' } })
    fireEvent.click(view.getByTestId('chat-send'))
    await act(async () => {
      host.engine.finish(`${FIXTURE}\n![gatto](https://example.org/c.png)`)
      await Promise.resolve()
    })
    expect(view.getAllByTestId('markup-code').length).toBeGreaterThan(0)
    expect(view.getAllByTestId('markup-table-row')).toHaveLength(2)
    expect(view.getByTestId('chat-answer-text').textContent).toContain('![gatto](https://')
    fireEvent.click(view.getByTestId('markup-link'))
    expect(view.getByTestId('chat-link-host').textContent).toBe('example.org')
    expect([...read].filter((name) => /Image|WebView|MediaViewer/.test(name))).toEqual([])
    expect(host.addresses).toEqual([])
  })
})
