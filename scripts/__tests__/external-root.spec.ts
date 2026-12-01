/**
 * `--root <dir>` — the repo dev tools against an addon developed in its OWN
 * repository (planning#842). Every spec builds a tmp external root with a
 * package.json, src, i18n and an installed ui-library; nothing is linked into
 * this checkout.
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { discoverExternalEntries } from '../check-addon-dist-footprint.ts'
import { errorLines, externalTsconfig } from '../typecheck-external.ts'
import { runCatalog } from '../i18n/cli.ts'
import { parseRootFlag } from '../lib/root-flag.ts'

const REPO = path.resolve(import.meta.dirname, '..', '..')
const roots: string[] = []

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

function externalRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-addon-'))
  roots.push(root)
  write(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: '@example/addon-x',
      version: '0.0.1',
      dominevo: { addons: [{ id: 'x', entry: 'dist/index.js' }] },
    }),
  )
  write(path.join(root, 'src/Page.tsx'), "export const c = '#123abc'\n")
  write(path.join(root, 'scripts/tool.tsx'), "export const c = '#123abc'\n")
  write(path.join(root, 'i18n/en.json'), '{\n  "title": "Title"\n}\n')
  write(path.join(root, 'i18n/it.json'), '{\n  "title": "Titolo"\n}\n')
  const lib = path.join(root, 'node_modules/@dominevo/ui-library')
  write(path.join(lib, 'dist/index.d.ts'), 'export declare function FixtureWidget(): null\n')
  write(
    path.join(lib, 'src/tailwind/dominevo-theme.css'),
    '@theme {\n  --color-fixture-brand: #123abc;\n}\n',
  )
  return root
}

function uiCheck(args: readonly string[]): { status: number; text: string } {
  const r = spawnSync(
    path.join(REPO, 'node_modules/.bin/tsx'),
    [path.join(REPO, 'scripts/ui/cli.ts'), 'check', ...args],
    { encoding: 'utf8', cwd: REPO },
  )
  return { status: r.status ?? -1, text: `${r.stdout}${r.stderr}` }
}

afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true })
})

describe('ui:check --root', () => {
  it('checks src/** of the root against its INSTALLED ui-library and names what it drops', () => {
    const root = externalRoot()
    const r = uiCheck(['src/Page.tsx', 'scripts/tool.tsx', '--root', root])
    expect(r.status).toBe(1)
    expect(r.text).toContain('fixture-brand')
    expect(r.text).toContain('dropped scripts/tool.tsx')
  })

  it('falls back to the workspace catalogue with a printed note', () => {
    const root = externalRoot()
    fs.rmSync(path.join(root, 'node_modules'), { recursive: true })
    const r = uiCheck(['src/Page.tsx', '--root', root])
    expect(r.text).toContain('no installed @dominevo/ui-library')
    expect(r.text).not.toContain('fixture-brand')
  })
})

describe('i18n --root', () => {
  it('sets, gets and lists in <root>/i18n', () => {
    const root = externalRoot()
    runCatalog(['set', 'page.save', 'Save', 'Salva', '--root', root], REPO)
    expect(runCatalog(['get', 'page.save', '--root', root], REPO)).toContain('"Salva"')
    expect(runCatalog(['keys', '', '--root', root], REPO)).toContain('page.save')
    expect(fs.readFileSync(path.join(root, 'i18n/en.json'), 'utf8')).toContain('"Save"')
  })
})

describe('changelog:add --root', () => {
  it('creates CHANGELOG.md with the Keep-a-Changelog header and the entry under [Unreleased]', () => {
    const root = externalRoot()
    const r = spawnSync(
      path.join(REPO, 'node_modules/.bin/tsx'),
      [
        path.join(REPO, 'scripts/changelog-add.ts'),
        '--root',
        root,
        'Added the thing',
        '--type',
        'added',
      ],
      { encoding: 'utf8', cwd: REPO },
    )
    expect(r.status).toBe(0)
    const text = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
    expect(text).toContain('# Changelog')
    expect(text).toContain('## [Unreleased]')
    expect(text).toContain('- Added the thing')
  })
})

describe('parseRootFlag', () => {
  it('refuses a root without package.json', () => {
    expect(() => parseRootFlag(['--root', os.tmpdir() + '/nope-' + Date.now()])).toThrow(
      /no package.json/,
    )
  })
})

describe('footprint --root', () => {
  it('discovers the addons of one external root, keyed by its dir name', () => {
    const root = externalRoot()
    const [entry] = discoverExternalEntries(root)
    expect(entry?.key).toBe(`${path.basename(root)}:x`)
    expect(entry?.entry).toBe(path.join(root, 'dist/index.js'))
  })
})

describe('typecheck:root', () => {
  it('extends the repo strictness and includes only the root src', () => {
    const root = externalRoot()
    const cfg = JSON.parse(externalTsconfig(root))
    expect(cfg.extends).toBe(path.join(REPO, 'tsconfig.base.json'))
    expect(cfg.include).toEqual([path.join(root, 'src')])
    expect(errorLines('a.ts(1,1): error TS2322: x\nFound 1 error')).toHaveLength(1)
  })
})
