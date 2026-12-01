import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkUtilitiesCss, utilitiesCssViolations } from '../validate/utilities-css.js'

const UTILITIES = `/*! tailwindcss v4 */
@layer theme, base, components, utilities;
@layer utilities {
  .bg-surface { background-color: var(--color-surface, #1c1917); }
  .shadow { --tw-shadow: 0 1px 3px #0003; box-shadow: var(--tw-shadow); }
}
@property --tw-shadow { syntax: "*"; inherits: false; }
@layer properties {
  @supports (x: y) {
    *, ::before, ::after, ::backdrop { --tw-shadow: 0 0 #0000; }
  }
}
`

describe('utilitiesCssViolations', () => {
  it('accepts utilities, including Tailwind own --tw-* plumbing', () => {
    expect(utilitiesCssViolations(UTILITIES)).toEqual([])
  })

  it('refuses a preflight reset', () => {
    expect(utilitiesCssViolations('*, ::before, ::after { box-sizing: border-box }')).toEqual([
      'preflight reset (`*, ::before …`)',
    ])
    expect(utilitiesCssViolations('html { line-height: 1.5 }')).toEqual([
      'preflight reset (`html` / `body`)',
    ])
    expect(utilitiesCssViolations('.a{color:red}body{margin:0}')).toEqual([
      'preflight reset (`html` / `body`)',
    ])
  })

  it('refuses token declarations, @theme and @custom-variant', () => {
    expect(utilitiesCssViolations(':root { --color-surface: red }')).toEqual([
      '`:root` / `:host` declaration',
    ])
    expect(utilitiesCssViolations('@property --color-x { syntax: "*"; inherits: true }')).toEqual([
      '`@property` declaration',
    ])
    expect(utilitiesCssViolations('@theme { --color-x: red }')).toEqual(['`@theme` block'])
    expect(utilitiesCssViolations('@custom-variant dark (&:is(.dark *));')).toEqual([
      '`@custom-variant`',
    ])
  })

  it('does not mistake a class named like a reset for one', () => {
    expect(utilitiesCssViolations('.html{color:red}.body-x{color:red}')).toEqual([])
  })
})

describe('checkUtilitiesCss', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })

  function pkgWith(utilitiesCss: string, files: Readonly<Record<string, string>>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-ucss-'))
    dirs.push(dir)
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'addon-x',
        dominevo: { addons: [{ id: 'x', pages: [{ id: 'main', utilitiesCss }] }] },
      }),
    )
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      fs.writeFileSync(path.join(dir, rel), content)
    }
    return dir
  }

  it('passes a built utilities-only file', () => {
    const dir = pkgWith('dist/page.utilities.css', { 'dist/page.utilities.css': UTILITIES })
    expect(checkUtilitiesCss(dir, 'addon-x')).toEqual([])
  })

  it('fails when the file was not built', () => {
    const dir = pkgWith('dist/page.utilities.css', {})
    expect(checkUtilitiesCss(dir, 'addon-x').map((f) => f.code)).toEqual(['utilities-css-missing'])
  })

  it('fails on a full Tailwind build (preflight + theme tokens)', () => {
    const full = '@layer base { *, ::before { box-sizing: border-box } }\n:root { --a: 1 }\n'
    const dir = pkgWith('dist/page.css', { 'dist/page.css': full })
    const findings = checkUtilitiesCss(dir, 'addon-x')
    expect(findings.map((f) => f.code)).toEqual([
      'utilities-css-not-utilities-only',
      'utilities-css-not-utilities-only',
    ])
    expect(findings.every((f) => f.level === 'error')).toBe(true)
  })

  it('fails on a path outside dist/', () => {
    const dir = pkgWith('src/page.css', { 'src/page.css': UTILITIES })
    expect(checkUtilitiesCss(dir, 'addon-x').map((f) => f.code)).toEqual(['utilities-css-path'])
  })

  it('says nothing for a page that declares none', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-ucss-'))
    dirs.push(dir)
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ dominevo: { addons: [{ id: 'x', pages: [{ id: 'main' }] }] } }),
    )
    expect(checkUtilitiesCss(dir, 'addon-x')).toEqual([])
  })
})
