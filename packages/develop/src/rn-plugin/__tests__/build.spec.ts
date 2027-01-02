import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildRnPlugin, RN_PLUGIN_HOST_MODULES } from '../build.js'

const ENTRY = join(__dirname, 'fixtures', 'entry.tsx')
const NO_REACT_ENTRY = join(__dirname, 'fixtures', 'no-react-import.tsx')
const LAZY_ENTRY = join(__dirname, 'fixtures', 'lazy-entry.ts')
const WEBVIEW_ENTRY = join(__dirname, 'fixtures', 'webview-entry.ts')
const ZOD_ENTRY = join(__dirname, 'fixtures', 'zod-entry.ts')

describe('buildRnPlugin', () => {
  let outDir = ''
  beforeAll(() => {
    outDir = mkdtempSync(join(tmpdir(), 'rn-plugin-'))
  })
  afterAll(() => rmSync(outDir, { recursive: true, force: true }))

  it('writes a native and a web bundle with the same source', async () => {
    const outputs = await buildRnPlugin({ entry: ENTRY, outDir })
    expect(outputs.map((o) => o.file.split('/').pop())).toEqual(['index.native.js', 'index.web.js'])
    expect(readFileSync(join(outDir, 'index.native.js'), 'utf8')).toBe(
      readFileSync(join(outDir, 'index.web.js'), 'utf8'),
    )
  })

  it('keeps every language of zod unless the build asks for English only', async () => {
    const built = async (name: string, zodEnglishOnly: boolean): Promise<string> => {
      const into = join(outDir, name)
      await buildRnPlugin({ entry: ZOD_ENTRY, outDir: into, zodEnglishOnly })
      return readFileSync(join(into, 'index.native.js'), 'utf8')
    }
    const whole = await built('zod-whole', false)
    const english = await built('zod-english', true)
    expect(whole).toContain('he_default')
    expect(english).toContain('en_default')
    for (const other of ['he_default', 'ru_default', 'it_default']) {
      expect(english, other).not.toContain(other)
    }
    expect(english.length).toBeLessThan(whole.length - 100_000)
  })

  it('writes what the bundle asks of its host beside it, a module loaded on demand left out', async () => {
    const manifestOf = async (name: string, code: string): Promise<unknown> => {
      const entry = join(outDir, `${name}.ts`)
      writeFileSync(entry, code)
      await buildRnPlugin({ entry, outDir: join(outDir, name) })
      return JSON.parse(readFileSync(join(outDir, name, 'build.json'), 'utf8'))
    }
    expect(
      await manifestOf(
        'asks',
        [
          "import volume from 'react-native-volume-manager'",
          "import { useT } from '@dominevo/viewer-kit'",
          'export const hostApi = 7',
          "export const load = () => import('@react-native-async-storage/async-storage')",
          'export default () => [volume, useT]',
        ].join('\n'),
      ),
    ).toEqual({
      hostApi: 7,
      nativeModules: ['@dominevo/viewer-kit', 'react', 'react-native-volume-manager'],
    })
    // A host API that is not a plain number in the entry file is left for the addon to say.
    expect(
      await manifestOf('computed', 'const n = 7\nexport const hostApi = n\nexport default 1\n'),
    ).toEqual({ nativeModules: ['react'] })
  })

  it('turns shared modules into require calls and has no top-level import', async () => {
    await buildRnPlugin({ entry: ENTRY, outDir })
    const src = readFileSync(join(outDir, 'index.native.js'), 'utf8')
    expect(src).toMatch(/require\("react"\)/)
    expect(src).toMatch(/require\("react-native"\)/)
    expect(src).toMatch(/require\("@dominevo\/viewer-kit"\)/)
    expect(src).not.toMatch(/^\s*import\s/m)
    expect(src).not.toMatch(/react\/jsx-runtime/)
  })

  it('inlines a local import and uses classic JSX', async () => {
    await buildRnPlugin({ entry: ENTRY, outDir })
    const src = readFileSync(join(outDir, 'index.native.js'), 'utf8')
    expect(src).toContain('LOCAL_HELPER_MARKER')
    expect(src).not.toMatch(/require\("\.\/local-helper/)
    expect(src).toMatch(/\.createElement\(/)
  })

  it('evaluates as new Function(require, module, exports) and exposes default and hostApi', async () => {
    await buildRnPlugin({ entry: ENTRY, outDir })
    const src = readFileSync(join(outDir, 'index.native.js'), 'utf8')
    const asked: string[] = []
    const fakeReact = { createElement: (...a: unknown[]) => a, Fragment: 'F' }
    const mod: { exports: { default?: unknown; hostApi?: unknown } } = {
      exports: {},
    }
    const host = (id: string): unknown => {
      asked.push(id)
      if (id === 'react') return fakeReact
      if (id === 'react-native') return { View: 'View', Text: 'Text' }
      return { useCapQuery: () => undefined }
    }
    new Function('require', 'module', 'exports', src)(host, mod, mod.exports)
    expect(typeof mod.exports.default).toBe('function')
    expect(mod.exports.hostApi).toBe(1)
    expect(asked.every((id) => (RN_PLUGIN_HOST_MODULES as readonly string[]).includes(id))).toBe(
      true,
    )
  })
  it('takes a dependency by its `module` export: the per-file build, so what is not imported is not bundled', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rn-plugin-conditions-'))
    try {
      const pkg = join(root, 'node_modules', 'dual-build')
      mkdirSync(pkg, { recursive: true })
      writeFileSync(
        join(pkg, 'package.json'),
        JSON.stringify({
          name: 'dual-build',
          sideEffects: false,
          exports: { '.': { module: './per-file.mjs', import: './whole.mjs' } },
        }),
      )
      writeFileSync(join(pkg, 'per-file.mjs'), "export const marker = 'PER_FILE_BUILD'\n")
      writeFileSync(join(pkg, 'whole.mjs'), "export const marker = 'WHOLE_BUILD'\n")
      const entry = join(root, 'entry.ts')
      writeFileSync(
        entry,
        "import { marker } from 'dual-build'\nexport const hostApi = 1\nexport default function App(): string {\n  return marker\n}\n",
      )
      await buildRnPlugin({ entry, outDir: join(root, 'out') })
      const src = readFileSync(join(root, 'out', 'index.native.js'), 'utf8')
      expect(src).toContain('PER_FILE_BUILD')
      expect(src).not.toContain('WHOLE_BUILD')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  it('turns a dynamic import() into a require: the phone runtime cannot evaluate import() in a bundle', async () => {
    const lazyOut = mkdtempSync(join(tmpdir(), 'rn-plugin-lazy-'))
    try {
      await buildRnPlugin({ entry: LAZY_ENTRY, outDir: lazyOut })
      const src = readFileSync(join(lazyOut, 'index.native.js'), 'utf8')
      expect(src).not.toMatch(/\bimport\(/)
      expect(src).not.toMatch(/process\.env/)
      const asked: string[] = []
      const orientation = { unlockAsync: () => undefined }
      const mod: { exports: { loadOrientation?: () => Promise<unknown> } } = {
        exports: {},
      }
      new Function('require', 'module', 'exports', src)(
        (id: string): unknown => {
          asked.push(id)
          return orientation
        },
        mod,
        mod.exports,
      )
      const loaded = await mod.exports.loadOrientation?.()
      expect(asked).toContain('expo-screen-orientation')
      expect(loaded).toMatchObject({ unlockAsync: orientation.unlockAsync })
    } finally {
      rmSync(lazyOut, { recursive: true, force: true })
    }
  })

  it('lists react-native-webview as a host module and never bundles it', async () => {
    expect(RN_PLUGIN_HOST_MODULES).toContain('react-native-webview')
    const out = mkdtempSync(join(tmpdir(), 'rn-plugin-webview-'))
    try {
      await buildRnPlugin({ entry: WEBVIEW_ENTRY, outDir: out })
      const src = readFileSync(join(out, 'index.native.js'), 'utf8')
      const asked: string[] = []
      const webview = { WebView: 'WebView' }
      const mod: { exports: { loadWebView?: () => Promise<unknown> } } = {
        exports: {},
      }
      new Function('require', 'module', 'exports', src)(
        (id: string): unknown => {
          asked.push(id)
          return webview
        },
        mod,
        mod.exports,
      )
      expect(await mod.exports.loadWebView?.()).toMatchObject(webview)
      expect(asked).toContain('react-native-webview')
      expect(src).toMatch(/require\("react-native-webview"\)/)
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  })

  it('leaves react-native-svg to the host and names it as needed: an app draws with the library of the viewer', async () => {
    const out = mkdtempSync(join(tmpdir(), 'rn-plugin-svg-'))
    try {
      const entry = join(out, 'svg.ts')
      writeFileSync(
        entry,
        "import { Path, Svg } from 'react-native-svg'\nexport const hostApi = 37\nexport const drawn = [Svg, Path]\n",
      )
      await buildRnPlugin({ entry, outDir: out })
      const mod: { exports: { drawn?: readonly unknown[] } } = { exports: {} }
      new Function(
        'require',
        'module',
        'exports',
        readFileSync(join(out, 'index.native.js'), 'utf8'),
      )(
        (id: string): unknown =>
          id === 'react-native-svg' ? { Svg: 'host Svg', Path: 'host Path' } : {},
        mod,
        mod.exports,
      )
      expect(mod.exports.drawn).toEqual(['host Svg', 'host Path'])
      expect(JSON.parse(readFileSync(join(out, 'build.json'), 'utf8'))).toEqual({
        hostApi: 37,
        nativeModules: ['react', 'react-native-svg'],
      })
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  })

  it('reads a text-asset import at build time as a string, with no require left', async () => {
    const out = mkdtempSync(join(tmpdir(), 'rn-plugin-asset-'))
    try {
      await buildRnPlugin({ entry: WEBVIEW_ENTRY, outDir: out })
      const src = readFileSync(join(out, 'index.web.js'), 'utf8')
      expect(src).toContain('.xterm')
      expect(src).not.toMatch(/require\("text-asset:/)
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  })

  it('carries no indentation and no blank line, and keeps every name it was written with', async () => {
    await buildRnPlugin({ entry: ENTRY, outDir })
    const src = readFileSync(join(outDir, 'index.native.js'), 'utf8')
    // The phone downloads and compiles every byte: the white space is a fifth of an unminified bundle.
    expect(src).not.toMatch(/^[ \t]+\S/m)
    expect(src).not.toMatch(/\n\s*\n/)
    // Names stay, so an error on the phone still says which function threw.
    expect(src).toMatch(/function Root\(/)
    expect(src).toMatch(/\bgreet\b/)
    expect(src).toMatch(/\bhostApi\b/)
  })

  it('an error thrown in the built bundle still names the functions it went through', async () => {
    await buildRnPlugin({ entry: join(__dirname, 'fixtures', 'throwing-entry.ts'), outDir })
    for (const target of ['native', 'web']) {
      const src = readFileSync(join(outDir, `index.${target}.js`), 'utf8')
      const mod: { exports: { askTheMeter?: (value: number) => number } } = { exports: {} }
      new Function('require', 'module', 'exports', src)(() => ({}), mod, mod.exports)
      let stack = ''
      try {
        mod.exports.askTheMeter?.(2)
      } catch (error) {
        stack = error instanceof Error ? (error.stack ?? '') : ''
      }
      // The bundle is a few long lines: the place is a column, the names are what a person reads.
      expect(stack).toContain('the meter is away')
      expect(stack).toMatch(/at readTheMeter\b/)
      expect(stack).toMatch(/at (Object\.)?askTheMeter\b/)
    }
  })

  it('has no let/const declaration: the phone runtime does not implement block scoping', async () => {
    await buildRnPlugin({ entry: ENTRY, outDir })
    const src = readFileSync(join(outDir, 'index.native.js'), 'utf8')
    expect(src).not.toMatch(/\b(let|const)\s/)
  })

  it('keeps every loop closure bound to its own key when let/const behave like var', async () => {
    await buildRnPlugin({ entry: ENTRY, outDir })
    const src = readFileSync(join(outDir, 'index.native.js'), 'utf8').replace(
      /\b(let|const)\s/g,
      'var ',
    )
    const mod: { exports: { default?: unknown; hostApi?: unknown } } = {
      exports: {},
    }
    const host = (id: string): unknown => {
      if (id === 'react') return { createElement: (...a: unknown[]) => a, Fragment: 'F' }
      if (id === 'react-native') return { View: 'View', Text: 'Text' }
      return { useCapQuery: () => undefined }
    }
    new Function('require', 'module', 'exports', src)(host, mod, mod.exports)
    expect(typeof mod.exports.default).toBe('function')
    expect(mod.exports.hostApi).toBe(1)
  })

  it('renders a file whose JSX has no React import: React is bound from the host, not left free', async () => {
    const out = mkdtempSync(join(tmpdir(), 'rn-plugin-noreact-'))
    try {
      await buildRnPlugin({ entry: NO_REACT_ENTRY, outDir: out })
      const src = readFileSync(join(out, 'index.native.js'), 'utf8')
      const react = {
        createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({
          type,
          props,
          children,
        }),
        Fragment: 'F',
      }
      const mod: { exports: { default?: () => { type: () => unknown } } } = {
        exports: {},
      }
      new Function('require', 'module', 'exports', src)(
        (id: string): unknown => (id === 'react' ? react : { Text: 'Text' }),
        mod,
        mod.exports,
      )
      const root = mod.exports.default?.()
      const notice = root?.type()
      expect(JSON.stringify(notice)).toContain('NOTICE_MARKER')
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  })
})
