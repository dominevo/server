/**
 * The addon-page CSS guard (D747): an addon page ships no CSS of its own at
 * runtime, so the host stylesheet must scan every page package. Model Studio
 * → Installed lost `gap-x-8` / `pl-1` / `bg-zinc-*` because admin-ui scanned
 * none of them.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BLOCK_BEGIN,
  BLOCK_END,
  coverageProblems,
  declaresAddonPage,
  expectedBlock,
  expectedScannedModule,
  HOST_CSS,
  pageOnlyClassDefinitions,
  pagePackages,
  SCANNED_MODULE,
  utilitiesCssProblems,
} from '../check-addon-page-css.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

describe('addon page discovery', () => {
  it('a package is a page package only when an addon declares pages', () => {
    expect(declaresAddonPage({ dominevo: { addons: [{ pages: [{ id: 'p' }] }] } })).toBe(true)
    expect(declaresAddonPage({ dominevo: { addons: [{ pages: [] }, {}] } })).toBe(false)
    expect(declaresAddonPage({ name: 'x' })).toBe(false)
  })

  it('finds Model Studio among the repo page packages', () => {
    expect(pagePackages()).toContain('addon-model-studio')
  })
})

describe('coverage', () => {
  const packages = ['addon-a', 'addon-b']

  it('a stylesheet without the block fails', () => {
    expect(coverageProblems('@import "tailwindcss";', packages)).toEqual([
      `${HOST_CSS} has no addon-page-sources block`,
    ])
  })

  it('a page package missing from the block fails — the Model Studio defect', () => {
    const css = [BLOCK_BEGIN, '@source "../../addon-a/src";', BLOCK_END].join('\n')
    expect(coverageProblems(css, packages)).toEqual(['page package not scanned: addon-b'])
  })

  it('a stale entry fails', () => {
    const css = expectedBlock([...packages, 'addon-gone'])
    expect(coverageProblems(css, packages)).toEqual([
      'scanned package declares no page: addon-gone',
    ])
  })

  it('the generated block passes', () => {
    expect(coverageProblems(`x\n${expectedBlock(packages)}\ny`, packages)).toEqual([])
  })

  it('the repo host stylesheet covers every page package', () => {
    const css = fs.readFileSync(path.join(ROOT, HOST_CSS), 'utf8')
    expect(coverageProblems(css, pagePackages())).toEqual([])
  })
})

describe('page-only class definitions', () => {
  it('flags @theme / @utility / @custom-variant in a page package stylesheet', () => {
    expect(
      pageOnlyClassDefinitions([
        { file: 'a.css', css: '@import "tailwindcss";\n@theme { --color-x: red; }' },
        { file: 'b.css', css: '@utility tab-4 { tab-size: 4; }' },
        { file: 'c.css', css: '@import "tailwindcss";\n:root { color-scheme: dark; }' },
      ]),
    ).toEqual(['a.css', 'b.css'])
  })
})

describe('utilitiesCss (D1116)', () => {
  const pkg = {
    dominevo: { addons: [{ pages: [{ id: 'main', utilitiesCss: 'dist/page.utilities.css' }] }] },
  }

  it('refuses a scanned package that declares utilitiesCss', () => {
    expect(utilitiesCssProblems('addon-a', pkg, ['addon-a'])).toEqual([
      'addon-a page "main" declares utilitiesCss but the package is scanned by the host build (D747): drop it',
    ])
  })

  it('accepts the declaration in a package the host does not scan', () => {
    expect(utilitiesCssProblems('addon-standalone', pkg, ['addon-a'])).toEqual([])
  })

  it('accepts a scanned package that declares none', () => {
    const plain = { dominevo: { addons: [{ pages: [{ id: 'main' }] }] } }
    expect(utilitiesCssProblems('addon-a', plain, ['addon-a'])).toEqual([])
  })

  it('no page package in this repo declares one', () => {
    for (const name of pagePackages()) {
      const pkgJson = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'packages', name, 'package.json'), 'utf8'),
      )
      expect(utilitiesCssProblems(name, pkgJson, pagePackages())).toEqual([])
    }
  })

  it('the generated scanned-set module is current', () => {
    expect(fs.readFileSync(path.join(ROOT, SCANNED_MODULE), 'utf8')).toBe(
      expectedScannedModule(pagePackages()),
    )
  })
})
