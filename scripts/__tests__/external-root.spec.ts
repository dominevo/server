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
import {
  budgetsFileFor,
  discoverExternalEntries,
  entriesFor,
} from '../check-addon-dist-footprint.ts'
import { errorLines, externalTsconfig, typecheckRoot } from '../typecheck-external.ts'
import { parseCatalogArgs, runCatalog } from '../i18n/cli.ts'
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

  // One tsx spawn per spec: three sequential spawns in one test outgrew the
  // per-test budget on a loaded machine without any of them being slow alone.
  it('a directory expands silently', () => {
    const root = externalRoot()
    write(path.join(root, 'src/a.spec.ts'), 'export {}\n')
    write(path.join(root, 'src/notes.md'), 'x\n')
    expect(uiCheck(['src', '--root', root]).text).not.toContain('dropped')
  })

  it('a named file outside src/** is explained', () => {
    const root = externalRoot()
    expect(uiCheck(['scripts/tool.tsx', '--root', root]).text).toContain('dropped scripts/tool.tsx')
  })

  it('an unsplit list says so', () => {
    const root = externalRoot()
    expect(uiCheck(['src/Page.tsx src/b.tsx', '--root', root]).text).toContain('contains spaces')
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
    const cfg: { extends: string; include: string[] } = JSON.parse(externalTsconfig(root))
    expect(cfg.extends).toBe(path.join(REPO, 'tsconfig.base.json'))
    expect(cfg.include).toEqual([path.join(root, 'src')])
    expect(errorLines('a.ts(1,1): error TS2322: x\nFound 1 error')).toHaveLength(1)
  })
})

describe('footprint --root selection', () => {
  it('uses the root budgets file and measures zero workspace addons', () => {
    const root = externalRoot()
    expect(budgetsFileFor(root)).toBe(path.join(root, 'addon-dist-footprint-budgets.json'))
    expect(budgetsFileFor(undefined)).toBe(
      path.join(REPO, 'scripts/addon-dist-footprint-budgets.json'),
    )
    const keys = entriesFor(root).map((e) => e.key)
    expect(keys).toEqual([`${path.basename(root)}:x`])
    expect(keys.some((k) => k.startsWith('addon-'))).toBe(false)
  })
})

describe('typecheck:root on a rooted project', () => {
  it('reports the error of the external src and nothing of the workspace', () => {
    const root = externalRoot()
    write(path.join(root, 'src/bad.ts'), 'export const a: number = "s"\n')
    const errors = typecheckRoot(root)
    expect(errors.some((e) => e.includes('bad.ts') && e.includes('TS2322'))).toBe(true)
    expect(errors.every((e) => e.includes('bad.ts') || e.includes('Page'))).toBe(true)
  })
})

describe('typecheck:root honours the addon tsconfig and its node_modules', () => {
  it('lib DOM, jsx and a package of the addon own node_modules resolve; the fallback base is not imposed', () => {
    const root = externalRoot()
    write(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'bundler',
          jsx: 'react-jsx',
          lib: ['ES2023', 'DOM'],
          strict: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ['src/**/*'],
      }),
    )
    const pkg = path.join(root, 'node_modules/@dominevo/ui-library')
    write(
      path.join(pkg, 'package.json'),
      JSON.stringify({
        name: '@dominevo/ui-library',
        types: 'dist/index.d.ts',
      }),
    )
    write(path.join(pkg, 'dist/index.d.ts'), 'export declare function FixtureWidget(): null\n')
    write(path.join(root, 'src/Page.tsx'), "export const c = '#123abc'\n")
    write(
      path.join(root, 'src/ok.tsx'),
      [
        "import { FixtureWidget } from '@dominevo/ui-library'",
        'export const el = document.createElement("div")',
        'export const w = FixtureWidget()',
        'export const f = (x: number) => <b>{x}</b>',
        '',
      ].join('\n'),
    )
    write(path.join(root, 'node_modules/@types/react/index.d.ts'), 'export {}\n')
    write(
      path.join(root, 'node_modules/react/jsx-runtime.d.ts'),
      'export declare const jsx: unknown\nexport declare const jsxs: unknown\nexport declare namespace JSX { interface IntrinsicElements { [k: string]: unknown } }\n',
    )
    const cfg: { extends: string } = JSON.parse(externalTsconfig(root))
    expect(cfg.extends).toBe(path.join(root, 'tsconfig.json'))
    const errors = typecheckRoot(root).filter((e) => e.includes('ok.tsx'))
    expect(errors).toEqual([])
  })
})

describe('parseRootFlag forms', () => {
  it('resolves a relative path, tolerates a trailing slash, refuses a missing value', () => {
    const root = externalRoot()
    const rel = path.relative(process.cwd(), root)
    expect(parseRootFlag(['--root', rel]).root).toBe(root)
    expect(parseRootFlag(['--root', `${root}/`]).root).toBe(root)
    expect(parseRootFlag([`--root=${root}`, 'x']).rest).toEqual(['x'])
    expect(() => parseRootFlag(['--root'])).toThrow(/missing --root value/)
    expect(() => parseRootFlag(['--root', '--force'])).toThrow(/missing --root value/)
  })
})

describe('refusals', () => {
  it('i18n: --root with --pkg is refused, a bad root gets the shared error', () => {
    const root = externalRoot()
    expect(() => parseCatalogArgs(['get', 'a', '--root', root, '--pkg', 'x'])).toThrow(
      /cannot be combined/,
    )
    expect(() => parseCatalogArgs(['get', 'a', '--root', `${root}/missing`])).toThrow(
      /no package.json/,
    )
  })

  it('ui:check: --staged with --root is refused', () => {
    const root = externalRoot()
    const r = uiCheck(['--staged', '--root', root])
    expect(r.status).toBe(2)
    expect(r.text).toContain('cannot be combined')
  })

  it('changelog:add: a leftover package positional is refused, not folded into the line', () => {
    const root = externalRoot()
    const r = spawnSync(
      path.join(REPO, 'node_modules/.bin/tsx'),
      [path.join(REPO, 'scripts/changelog-add.ts'), '--root', root, 'addon-x', 'a line'],
      { encoding: 'utf8', cwd: REPO },
    )
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('ONE quoted argument')
    expect(fs.existsSync(path.join(root, 'CHANGELOG.md'))).toBe(false)
  })
})
