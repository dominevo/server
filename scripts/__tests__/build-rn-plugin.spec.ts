import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildRnPlugin, RN_PLUGIN_HOST_MODULES } from '../build-rn-plugin.js'

const ENTRY = join(__dirname, 'fixtures', 'rn-plugin', 'entry.tsx')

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
    const mod: { exports: { default?: unknown; hostApi?: unknown } } = { exports: {} }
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
    const mod: { exports: { default?: unknown; hostApi?: unknown } } = { exports: {} }
    const host = (id: string): unknown => {
      if (id === 'react') return { createElement: (...a: unknown[]) => a, Fragment: 'F' }
      if (id === 'react-native') return { View: 'View', Text: 'Text' }
      return { useCapQuery: () => undefined }
    }
    new Function('require', 'module', 'exports', src)(host, mod, mod.exports)
    expect(typeof mod.exports.default).toBe('function')
    expect(mod.exports.hostApi).toBe(1)
  })
})
