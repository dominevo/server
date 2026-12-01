import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scaffoldAddon } from '../scaffold/addon.js'
import { SCAFFOLD_KINDS, SCAFFOLD_TARGETS } from '../types.js'
import type { ScaffoldKind, ScaffoldTarget } from '../types.js'
import { validateAddon } from '../validate/addon.js'

const tmpDirs: string[] = []

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value), 'utf8')
}

/** A workspace with the two framework packages' versions and a cap file per name asked for. */
function makeWorkspace(capNames: readonly string[] = []): string {
  const root = tmp('dominevo-ws-')
  writeJson(path.join(root, 'package.json'), {
    name: 'dominevo',
    workspaces: ['packages/*'],
  })
  writeJson(path.join(root, 'packages', 'types', 'package.json'), {
    version: '7.8.9',
  })
  writeJson(path.join(root, 'packages', 'ui-library', 'package.json'), {
    version: '4.5.6',
  })
  addCaps(root, capNames)
  return root
}

function addCaps(root: string, names: readonly string[]): void {
  const capsDir = path.join(root, 'packages', 'types', 'src', 'capabilities')
  fs.mkdirSync(capsDir, { recursive: true })
  for (const name of names) {
    fs.writeFileSync(
      path.join(capsDir, `${name}.cap.ts`),
      `export const c = { name: '${name}', scope: 'system', mode: 'collection', methods: {} } as const\n`,
      'utf8',
    )
  }
}

function read(dir: string, relative: string): string {
  return fs.readFileSync(path.join(dir, relative), 'utf8')
}

function allFiles(dir: string, base: string = dir): readonly string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const abs = path.join(dir, entry.name)
    return entry.isDirectory() ? allFiles(abs, base) : [path.relative(base, abs)]
  })
}

interface ManifestShape {
  readonly dominevo: {
    readonly addons: readonly {
      readonly capabilities: readonly { readonly name: string }[]
      readonly pages?: readonly {
        readonly utilitiesCss?: string
        readonly remoteName: string
      }[]
    }[]
  }
  readonly keywords: readonly string[]
  readonly scripts: Readonly<Record<string, string>>
  readonly peerDependencies: Readonly<Record<string, string>>
}

function manifestOf(dir: string): ManifestShape {
  return JSON.parse(read(dir, 'package.json')) as ManifestShape
}

const CLEAN_UTILITIES_CSS = '@layer utilities { .p-4 { padding: 1rem } }\n'

describe('scaffold_addon: an absolute directory', () => {
  it('is used as given, never joined under the workspace', () => {
    const workspace = makeWorkspace()
    const outside = tmp('dominevo-out-')
    const result = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'far-away',
      directory: outside,
    })
    expect(result.packageDir).toBe(path.join(outside, 'addon-far-away'))
    expect(fs.existsSync(path.join(outside, 'addon-far-away', 'package.json'))).toBe(true)
    expect(fs.existsSync(path.join(workspace, outside))).toBe(false)
    expect(result.relativeDir).toBe('addon-far-away')
  })

  it('a relative directory stays under the workspace', () => {
    const workspace = makeWorkspace()
    const result = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'near',
      directory: 'extras',
    })
    expect(result.packageDir).toBe(path.join(workspace, 'extras', 'addon-near'))
  })
})

describe('scaffold_addon: every kind x target', () => {
  const cases: readonly (readonly [ScaffoldKind, ScaffoldTarget])[] = SCAFFOLD_KINDS.flatMap(
    (kind) => SCAFFOLD_TARGETS.map((target) => [kind, target] as const),
  )

  it.each(cases)('%s / %s: scaffold, then validate passes', (kind, target) => {
    const workspace = makeWorkspace()
    const outside = tmp('dominevo-out-')
    const scaffolded = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'probe-thing',
      kind,
      target,
      ...(target === 'standalone' ? { directory: outside } : {}),
    })
    const manifest = manifestOf(scaffolded.packageDir)
    addCaps(
      workspace,
      manifest.dominevo.addons.flatMap((a) => a.capabilities.map((c) => c.name)),
    )
    // The build writes the utilities stylesheet; stand in for it.
    for (const addon of manifest.dominevo.addons) {
      for (const page of addon.pages ?? []) {
        if (page.utilitiesCss !== undefined) {
          const file = path.join(scaffolded.packageDir, page.utilitiesCss)
          fs.mkdirSync(path.dirname(file), { recursive: true })
          fs.writeFileSync(file, CLEAN_UTILITIES_CSS, 'utf8')
        }
      }
    }

    const result = validateAddon(workspace, scaffolded.packageDir)
    expect(result.findings.filter((f) => f.level === 'error')).toEqual([])
    expect(result.ok).toBe(true)
  })

  it.each(cases)('%s / %s: no `camstack` key, keyword or path anywhere', (kind, target) => {
    const workspace = makeWorkspace()
    const outside = tmp('dominevo-out-')
    const { packageDir } = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'probe-thing',
      kind,
      target,
      directory: outside,
    })
    for (const file of allFiles(packageDir)) {
      if (file === path.join('tools', 'vite-lib.preset.ts')) continue
      expect(read(packageDir, file).toLowerCase(), file).not.toContain('camstack')
    }
    expect(manifestOf(packageDir).keywords).toContain('dominevo-addon')
  })
})

describe('scaffold_addon: target standalone', () => {
  function standalone(kind: ScaffoldKind): string {
    const outside = tmp('dominevo-out-')
    return scaffoldAddon({
      workspaceRoot: makeWorkspace(),
      name: 'free-addon',
      kind,
      target: 'standalone',
      directory: outside,
    }).packageDir
  }

  it('is self-contained: own tsconfig, the preset copied in, nothing reaching ../../', () => {
    const dir = standalone('empty')
    const tsconfig = read(dir, 'tsconfig.json')
    expect(tsconfig).not.toContain('extends')
    expect(read(dir, 'vite.config.ts')).toContain('./tools/vite-lib.preset.ts')
    expect(read(dir, 'tools/vite-lib.preset.ts')).toContain('export function buildLibPreset')
    for (const file of ['tsconfig.json', 'vite.config.ts', 'package.json']) {
      expect(read(dir, file), file).not.toContain('../../')
    }
    expect(read(dir, '.gitignore')).toContain('node_modules')
    expect(read(dir, 'README.md')).toContain('npm run deploy')
    expect(manifestOf(dir).scripts['deploy']).toBe('dominevo deploy .')
  })

  it('pins the framework peers to the versions the workspace publishes', () => {
    const dir = standalone('app-page')
    const peers = manifestOf(dir).peerDependencies
    expect(peers['@dominevo/types']).toBe('^7.8.9')
    expect(peers['@dominevo/ui-library']).toBe('^4.5.6')
  })

  it('the workspace target keeps extending the workspace', () => {
    const workspace = makeWorkspace()
    const { packageDir } = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'inside',
    })
    expect(read(packageDir, 'tsconfig.json')).toContain('../../tsconfig.base.json')
    expect(fs.existsSync(path.join(packageDir, 'tools'))).toBe(false)
  })
})

describe('scaffold_addon: kind app-page', () => {
  it('standalone emits the server entry, the page remote, pages[], app-source, i18n and the proxy stub', () => {
    const outside = tmp('dominevo-out-')
    const { packageDir } = scaffoldAddon({
      workspaceRoot: makeWorkspace(),
      name: 'my-app',
      kind: 'app-page',
      target: 'standalone',
      directory: outside,
    })
    expect(allFiles(packageDir).toSorted()).toEqual(
      [
        '.gitignore',
        'CHANGELOG.md',
        'DEVELOP.md',
        'README.md',
        'i18n/en.json',
        'i18n/it.json',
        'index.html',
        'package.json',
        'src/app-source.ts',
        'src/i18n/en.json',
        'src/i18n/index.ts',
        'src/i18n/it.json',
        'src/index.ts',
        'src/my-app.addon.ts',
        'src/page.tsx',
        'src/page.utilities.css',
        'src/vite-env.d.ts',
        'tools/vite-lib.preset.ts',
        'tsconfig.json',
        'vite.config.ts',
        'vite.page.config.ts',
      ].toSorted(),
    )

    const manifest = manifestOf(packageDir)
    const addon = manifest.dominevo.addons[0]
    expect(addon?.capabilities.map((c) => c.name)).toEqual(['addon-pages-source', 'app-source'])
    expect(addon?.pages?.[0]?.remoteName).toBe('addon_my_app_page')
    expect(addon?.pages?.[0]?.utilitiesCss).toBe('dist/page.utilities.css')

    expect(read(packageDir, 'src/my-app.addon.ts')).toContain('this.ctx.dataPlane?.proxy(')
    expect(read(packageDir, 'src/my-app.addon.ts')).toContain(
      "utilitiesCss: 'dist/page.utilities.css'",
    )
    expect(read(packageDir, 'DEVELOP.md')).toContain('dominevo deploy .')
    expect(read(packageDir, 'DEVELOP.md')).not.toContain('dominevo deploy packages/')
    expect(read(packageDir, 'src/app-source.ts')).toContain("kind: 'addon-page'")
    expect(read(packageDir, 'vite.page.config.ts')).toContain("name: 'addon_my_app_page'")
    expect(read(packageDir, 'vite.page.config.ts')).toContain('>=4.5.6')
    expect(read(packageDir, 'vite.page.config.ts')).not.toContain('../../')
    expect(read(packageDir, 'src/page.utilities.css')).toBe(
      [
        '@layer theme, base, components, utilities;',
        '@import "tailwindcss/utilities.css" layer(utilities);',
        '@reference "@dominevo/ui-library/theme-reference.css";',
        '',
      ].join('\n'),
    )
    expect(JSON.parse(read(packageDir, 'src/i18n/it.json'))).toHaveProperty('page.title')
    expect(JSON.parse(read(packageDir, 'i18n/en.json'))).toHaveProperty('manifest.my-app.name')
  })

  it('in the workspace it declares no utilitiesCss: the admin-ui build scans the package (D747)', () => {
    const { packageDir } = scaffoldAddon({
      workspaceRoot: makeWorkspace(),
      name: 'in-repo',
      kind: 'app-page',
    })
    expect(manifestOf(packageDir).dominevo.addons[0]?.pages?.[0]?.utilitiesCss).toBeUndefined()
    expect(read(packageDir, 'src/page.tsx')).toContain("import './index.css'")
    expect(fs.existsSync(path.join(packageDir, 'src/page.utilities.css'))).toBe(false)
  })
})

describe('validate_addon: manifest key and standalone pages', () => {
  it('refuses a manifest that still uses the `camstack` key', () => {
    const workspace = makeWorkspace()
    const dir = tmp('dominevo-legacy-')
    writeJson(path.join(dir, 'package.json'), {
      name: 'old-addon',
      camstack: {
        addons: [{ id: 'old', name: 'Old', entry: './dist/old.addon.js' }],
      },
    })
    const result = validateAddon(workspace, dir)
    expect(result.ok).toBe(false)
    expect(result.findings.map((f) => f.code)).toContain('legacy-manifest-key')
    expect(result.findings[0]?.message).toContain('`dominevo`')
  })

  it('refuses the legacy key even next to a valid `dominevo` one', () => {
    const workspace = makeWorkspace()
    const { packageDir } = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'both-keys',
      directory: tmp('dominevo-out-'),
    })
    const pkg = JSON.parse(read(packageDir, 'package.json')) as Record<string, unknown>
    writeJson(path.join(packageDir, 'package.json'), { ...pkg, camstack: {} })
    const result = validateAddon(workspace, packageDir)
    expect(result.findings.map((f) => f.code)).toContain('legacy-manifest-key')
  })

  it('a standalone page that does not declare utilitiesCss is an error', () => {
    const workspace = makeWorkspace(['addon-pages-source', 'app-source'])
    const { packageDir } = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'unstyled',
      kind: 'app-page',
      target: 'standalone',
      directory: tmp('dominevo-out-'),
    })
    const manifest = JSON.parse(read(packageDir, 'package.json')) as {
      dominevo: { addons: { pages: Record<string, unknown>[] }[] }
    } & Record<string, unknown>
    for (const page of manifest.dominevo.addons[0]?.pages ?? []) delete page['utilitiesCss']
    writeJson(path.join(packageDir, 'package.json'), manifest)

    const result = validateAddon(workspace, packageDir)
    expect(result.findings.map((f) => f.code)).toContain('utilities-css-undeclared')
  })

  it('a standalone page whose stylesheet is not built yet says so', () => {
    const workspace = makeWorkspace(['addon-pages-source', 'app-source'])
    const { packageDir } = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'not-built',
      kind: 'app-page',
      target: 'standalone',
      directory: tmp('dominevo-out-'),
    })
    const result = validateAddon(workspace, packageDir)
    expect(result.findings.map((f) => f.code)).toContain('utilities-css-missing')
  })
})
