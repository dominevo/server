import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildRnPlugin, RN_PLUGIN_HOST_MODULES } from '../rn-plugin/build.js'
import { scaffoldAddon } from '../scaffold/addon.js'

const tmpDirs: string[] = []
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

function makeWorkspace(): string {
  const root = tmp('dominevo-ws-')
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }))
  for (const [pkg, version] of [
    ['types', '7.8.9'],
    ['ui-library', '4.5.6'],
    ['viewer-kit', '1.2.3'],
    ['develop', '2.3.4'],
  ] as const) {
    const dir = path.join(root, 'packages', pkg)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }))
  }
  return root
}

function read(dir: string, relative: string): string {
  return fs.readFileSync(path.join(dir, relative), 'utf8')
}

interface PackageShape {
  readonly dominevo: {
    readonly addons: readonly {
      readonly capabilities: readonly { readonly name: string }[]
      readonly pages?: readonly unknown[]
    }[]
  }
  readonly files: readonly string[]
  readonly scripts: Readonly<Record<string, string>>
  readonly devDependencies: Readonly<Record<string, string>>
}

function pkgOf(dir: string): PackageShape {
  return JSON.parse(read(dir, 'package.json')) as PackageShape
}

interface Evaluated {
  readonly asked: readonly string[]
  readonly exports: { default?: unknown; hostApi?: unknown }
}

/** Evaluate a built bundle the way the viewer does: `new Function` over a require that only knows the host ids. */
function evaluate(bundle: string, withheld: readonly string[] = []): Evaluated {
  const asked: string[] = []
  const hostRequire = (id: string): object => {
    asked.push(id)
    const known = RN_PLUGIN_HOST_MODULES.some((m) => id === m || id.startsWith(`${m}/`))
    if (!known || withheld.includes(id)) {
      throw new Error(`module ${id} is not provided by this app (host API 4)`)
    }
    return {}
  }
  const module: { exports: Evaluated['exports'] } = { exports: {} }
  new Function('require', 'module', 'exports', fs.readFileSync(bundle, 'utf8'))(
    hostRequire,
    module,
    module.exports,
  )
  return { asked, exports: module.exports }
}

describe('scaffold_addon kind native-app', () => {
  it('workspace: the app alone, no page, built by build:app', () => {
    const { packageDir, filesWritten } = scaffoldAddon({
      workspaceRoot: makeWorkspace(),
      name: 'probe-app',
      kind: 'native-app',
    })
    const pkg = pkgOf(packageDir)
    expect(pkg.dominevo.addons[0]?.capabilities).toEqual([{ name: 'app-source' }])
    expect(pkg.dominevo.addons[0]?.pages).toBeUndefined()
    expect(pkg.scripts['build']).toBe('vite build && npm run build:app')
    expect(pkg.scripts['build:app']).toBe(
      'tsx ../../scripts/build-rn-plugin.ts src/rn-app/index.tsx dist/rn-app',
    )
    expect(pkg.files).toEqual(expect.arrayContaining(['dist', 'i18n']))
    expect(filesWritten).toEqual(
      expect.arrayContaining([
        expect.stringContaining('src/rn-app/index.tsx'),
        expect.stringContaining('src/rn-app/plugin-version.ts'),
        expect.stringContaining('src/__tests__/bundle.spec.ts'),
        expect.stringContaining('i18n/it.json'),
      ]),
    )
    expect(read(packageDir, 'src/app-source.ts')).toContain("kind: 'rn-plugin'")
    expect(read(packageDir, 'src/probe-app.addon.ts')).toContain('readPluginVersion')
    expect(read(packageDir, 'src/rn-app/index.tsx')).toContain('export const hostApi = 4')
  })

  it('standalone: builds with the published bin and types the kit from its package', () => {
    const { packageDir } = scaffoldAddon({
      workspaceRoot: makeWorkspace(),
      name: 'probe-app',
      kind: 'native-app',
      target: 'standalone',
      directory: tmp('dominevo-out-'),
    })
    const pkg = pkgOf(packageDir)
    expect(pkg.scripts['build:app']).toBe(
      'dominevo-develop build-rn-plugin src/rn-app/index.tsx dist/rn-app',
    )
    expect(pkg.devDependencies['@dominevo/viewer-kit']).toBe('^1.2.3')
    expect(pkg.devDependencies['@dominevo/develop']).toBe('^2.3.4')
    expect(read(packageDir, 'README.md')).toContain('dominevo-app')
  })

  it('the emitted app builds and evaluates against a fake host, and a withheld host module fails by name', async () => {
    const { packageDir } = scaffoldAddon({
      workspaceRoot: makeWorkspace(),
      name: 'probe-app',
      kind: 'native-app',
    })
    const out = tmp('dominevo-bundle-')
    await buildRnPlugin({ entry: path.join(packageDir, 'src/rn-app/index.tsx'), outDir: out })
    const { exports, asked } = evaluate(path.join(out, 'index.native.js'))
    expect(typeof exports.default).toBe('function')
    expect(exports.hostApi).toBe(4)
    expect(asked).toContain('@dominevo/viewer-kit')
    expect(() => evaluate(path.join(out, 'index.native.js'), ['@dominevo/viewer-kit'])).toThrow(
      /module @dominevo\/viewer-kit is not provided/,
    )
  })
})

describe('scaffold_addon kind app-page with native', () => {
  it('ships both forms from one addon: the page remote and the app, the page the fallback entry', () => {
    const { packageDir } = scaffoldAddon({
      workspaceRoot: makeWorkspace(),
      name: 'probe-both',
      kind: 'app-page',
      native: true,
    })
    const pkg = pkgOf(packageDir)
    expect(pkg.dominevo.addons[0]?.capabilities).toEqual([
      { name: 'addon-pages-source' },
      { name: 'app-source' },
    ])
    expect(pkg.dominevo.addons[0]?.pages).toHaveLength(1)
    expect(pkg.scripts['build']).toBe(
      'vite build && vite build -c vite.page.config.ts && npm run build:app',
    )
    expect(fs.existsSync(path.join(packageDir, 'vite.page.config.ts'))).toBe(true)
    expect(fs.existsSync(path.join(packageDir, 'src/rn-app/index.tsx'))).toBe(true)
    const source = read(packageDir, 'src/app-source.ts')
    expect(source).toContain("kind: 'rn-plugin'")
    expect(source).toContain("kind: 'addon-page'")
    expect(read(packageDir, 'src/probe-both.addon.ts')).toContain('readPluginVersion')
    expect(read(packageDir, 'tsconfig.json')).toContain('viewer-kit')
  })

  it('without native, app-page is unchanged: no app files, no build:app', () => {
    const { packageDir, filesWritten } = scaffoldAddon({
      workspaceRoot: makeWorkspace(),
      name: 'probe-page',
      kind: 'app-page',
    })
    expect(pkgOf(packageDir).scripts['build:app']).toBeUndefined()
    expect(filesWritten.some((f) => f.includes('rn-app'))).toBe(false)
    expect(read(packageDir, 'src/app-source.ts')).not.toContain('rn-plugin')
  })

  it('native on any other kind is refused', () => {
    expect(() =>
      scaffoldAddon({
        workspaceRoot: makeWorkspace(),
        name: 'probe-bad',
        kind: 'provider',
        native: true,
      }),
    ).toThrow(/native/)
  })
})
