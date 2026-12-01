/**
 * The build step that ships the framework catalogs beside a self-contained
 * addon (planning#851). Without the copy every translated word of a notification
 * falls back to English on a node, silently.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bundledFrameworkCatalogs,
  bundleCarriesCatalogLookup,
} from '../../tools/build/framework-catalogs-plugin.ts'

describe('bundleCarriesCatalogLookup', () => {
  it('sees the lookup by its source module even when the literal was rewritten', () => {
    expect(
      bundleCarriesCatalogLookup([
        {
          code: 'const d = prefix + "fw-cat"',
          moduleIds: ['/repo/packages/types/src/i18n/framework-catalogs-node.ts'],
        },
      ]),
    ).toBe(true)
  })

  it.each([
    ["'framework-catalogs'"],
    ['"framework-catalogs"'],
    ['`framework-catalogs`'],
  ])('sees the lookup by its emitted literal, quoted as %s', (literal) => {
    expect(
      bundleCarriesCatalogLookup([{ code: `const d = ${literal}`, moduleIds: ['/x/a.ts'] }]),
    ).toBe(true)
  })

  it('does not fire for an addon that never touches the lookup', () => {
    expect(
      bundleCarriesCatalogLookup([
        { code: 'const framework = 1 // framework-catalogs are not a string here', moduleIds: [] },
      ]),
    ).toBe(false)
  })
})

describe('bundledFrameworkCatalogs', () => {
  const dirs: string[] = []
  const originalCwd = process.cwd()

  afterEach(() => {
    process.chdir(originalCwd)
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  })

  /** `<root>/types/i18n/caps/en.json` and an addon dir `<root>/addon` to build from. */
  function workspace(withCatalogs: boolean): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-catalogs-'))
    dirs.push(root)
    fs.mkdirSync(path.join(root, 'addon'))
    if (withCatalogs) {
      fs.mkdirSync(path.join(root, 'types', 'i18n', 'caps'), { recursive: true })
      fs.writeFileSync(path.join(root, 'types', 'i18n', 'caps', 'en.json'), '{}')
    }
    return path.join(root, 'addon')
  }

  function run(addonDir: string, chunk: { code: string; moduleIds: string[] }): { error: unknown } {
    process.chdir(addonDir)
    const plugin = bundledFrameworkCatalogs('dist')
    const generate = plugin.generateBundle
    const close = plugin.closeBundle
    const hook = (fn: unknown): ((...args: unknown[]) => void) =>
      typeof fn === 'function' ? (...args) => fn.apply({}, args) : () => {}
    hook(typeof generate === 'object' ? generate.handler : generate)(
      {},
      { 'a.js': { type: 'chunk', ...chunk } },
    )
    try {
      hook(typeof close === 'object' ? close.handler : close)()
      return { error: undefined }
    } catch (error) {
      return { error }
    }
  }

  it('copies the catalogs into dist/framework-catalogs when the bundle carries the lookup', () => {
    const addon = workspace(true)
    const result = run(addon, { code: 'x', moduleIds: ['/p/framework-catalogs-node.ts'] })
    expect(result.error).toBeUndefined()
    expect(fs.existsSync(path.join(addon, 'dist', 'framework-catalogs', 'caps', 'en.json'))).toBe(
      true,
    )
  })

  it('copies nothing for a bundle that does not carry the lookup', () => {
    const addon = workspace(true)
    run(addon, { code: 'x', moduleIds: ['/p/other.ts'] })
    expect(fs.existsSync(path.join(addon, 'dist', 'framework-catalogs'))).toBe(false)
  })

  it('fails the build, loudly, when the catalogs it must ship are not built', () => {
    const addon = workspace(false)
    const result = run(addon, { code: 'x', moduleIds: ['/p/framework-catalogs-node.ts'] })
    expect(String(result.error)).toContain('framework catalogs not found')
  })
})
