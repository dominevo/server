import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { transformSync } from 'esbuild'
import { afterEach, describe, expect, it } from 'vitest'
import { scaffoldAddon } from '../scaffold/addon.js'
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

function makeWorkspace(versions: { types: string; ui: string }): string {
  const root = tmp('dominevo-ws-')
  writeJson(path.join(root, 'package.json'), { name: 'dominevo', workspaces: ['packages/*'] })
  writeJson(path.join(root, 'packages', 'types', 'package.json'), { version: versions.types })
  writeJson(path.join(root, 'packages', 'ui-library', 'package.json'), { version: versions.ui })
  fs.mkdirSync(path.join(root, 'packages', 'types', 'src', 'capabilities'), { recursive: true })
  return root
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

interface PeerManifest {
  readonly peerDependencies: Readonly<Record<string, string>>
}

describe('scaffold_addon: peer floors (D1116 is the first release that carries what a page needs)', () => {
  it('a checkout at 0.1.19 / 0.1.13 still emits ^0.1.20 / ^0.1.14', () => {
    const workspace = makeWorkspace({ types: '0.1.19', ui: '0.1.13' })
    const { packageDir } = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'floored',
      kind: 'app-page',
      target: 'standalone',
      directory: tmp('dominevo-out-'),
    })
    const peers = (JSON.parse(read(packageDir, 'package.json')) as PeerManifest).peerDependencies
    expect(peers['@dominevo/types']).toBe('^0.1.20')
    expect(peers['@dominevo/ui-library']).toBe('^0.1.14')
    expect(read(packageDir, 'vite.page.config.ts')).toContain(">=0.1.14'")
  })

  it('a newer checkout keeps its own version', () => {
    const workspace = makeWorkspace({ types: '0.2.3', ui: '0.1.30' })
    const { packageDir } = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'newer',
      kind: 'app-page',
      target: 'standalone',
      directory: tmp('dominevo-out-'),
    })
    const peers = (JSON.parse(read(packageDir, 'package.json')) as PeerManifest).peerDependencies
    expect(peers['@dominevo/types']).toBe('^0.2.3')
    expect(peers['@dominevo/ui-library']).toBe('^0.1.30')
  })

  it('a workspace without the framework packages falls back to the floor, never a wildcard', () => {
    const { packageDir } = scaffoldAddon({
      workspaceRoot: tmp('dominevo-bare-'),
      name: 'bare',
      target: 'standalone',
      directory: tmp('dominevo-out-'),
    })
    const peers = (JSON.parse(read(packageDir, 'package.json')) as PeerManifest).peerDependencies
    expect(peers['@dominevo/types']).toBe('^0.1.20')
  })
})

describe('scaffold_addon: operator text in templates', () => {
  const displayName = `It's "quoted" */ \${x} \\ <b>`
  const description = `Says "hi" and it's fine */ \${y}`

  it.each(['empty', 'app-page'] as const)('%s: every generated file still parses', (kind) => {
    const { packageDir } = scaffoldAddon({
      workspaceRoot: makeWorkspace({ types: '0.1.20', ui: '0.1.14' }),
      name: 'quoted',
      kind,
      target: 'standalone',
      displayName,
      description,
      directory: tmp('dominevo-out-'),
    })
    for (const file of allFiles(packageDir)) {
      const text = read(packageDir, file)
      if (file.endsWith('.json')) {
        expect(() => JSON.parse(text), file).not.toThrow()
      } else if (file.endsWith('.ts') || file.endsWith('.tsx')) {
        const loader = file.endsWith('.tsx') ? 'tsx' : 'ts'
        expect(() => transformSync(text, { loader }), file).not.toThrow()
      }
    }
    const manifest = JSON.parse(read(packageDir, 'package.json')) as {
      description: string
      dominevo: { displayName: string }
    }
    // `*/` is neutralised (it would close a comment); everything else round-trips.
    expect(manifest.description).toBe(description.replaceAll('*/', '* /'))
    expect(manifest.dominevo.displayName).toBe(displayName.replaceAll('*/', '* /'))
  })
})

describe('scaffold_addon: standalone README', () => {
  it('names the utilities stylesheet only for a page', () => {
    const base = {
      workspaceRoot: makeWorkspace({ types: '0.1.20', ui: '0.1.14' }),
      name: 'readme-probe',
      target: 'standalone',
    } as const
    const plain = scaffoldAddon({ ...base, directory: tmp('dominevo-out-') })
    const page = scaffoldAddon({ ...base, kind: 'app-page', directory: tmp('dominevo-out-') })
    expect(read(plain.packageDir, 'README.md')).not.toContain('page.utilities.css')
    expect(read(page.packageDir, 'README.md')).toContain('page.utilities.css')
  })
})

describe('validate_addon: declared capabilities', () => {
  it('compares against the workspace caps even when the directory holds none', () => {
    const workspace = makeWorkspace({ types: '0.1.20', ui: '0.1.14' })
    const { packageDir } = scaffoldAddon({
      workspaceRoot: workspace,
      name: 'needs-caps',
      kind: 'app-page',
    })
    const result = validateAddon(workspace, packageDir)
    expect(result.findings.map((f) => f.code)).toContain('unknown-capability')
  })

  it('skips the comparison only when there is no capabilities directory at all', () => {
    const bare = tmp('dominevo-bare-')
    const { packageDir } = scaffoldAddon({
      workspaceRoot: bare,
      name: 'needs-caps',
      kind: 'app-page',
      target: 'standalone',
      directory: tmp('dominevo-out-'),
    })
    const result = validateAddon(bare, packageDir)
    expect(result.findings.map((f) => f.code)).not.toContain('unknown-capability')
  })
})
