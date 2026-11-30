/**
 * The framework catalogs reach a node: `@dominevo/types` publishes `i18n/`
 * and exports `./i18n/*`. Without the `files` entry the hub closure ships no
 * Italian (D1112).
 */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

const ManifestSchema = z.object({
  files: z.array(z.string()),
  exports: z.record(z.string(), z.unknown()),
})
const PackSchema = z.array(z.object({ files: z.array(z.object({ path: z.string() })) }))

const CATALOG_FILES = [
  'i18n/caps/en.json',
  'i18n/caps/it.json',
  'i18n/caps/sources/it.json',
  'i18n/vocab/en.json',
  'i18n/vocab/it.json',
  'i18n/vocab/sources/it.json',
]

describe('@dominevo/types publishes the framework catalogs', () => {
  const manifest = ManifestSchema.parse(
    JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8')),
  )

  it('lists i18n in "files" and exports ./i18n/*', () => {
    expect(manifest.files).toContain('i18n')
    expect(manifest.exports['./i18n/*']).toBe('./i18n/*')
  })

  it('has every catalog file on disk', () => {
    for (const rel of CATALOG_FILES) {
      expect(fs.existsSync(path.join(PACKAGE_DIR, rel)), rel).toBe(true)
    }
  })

  // `npm pack` is a child process: a loaded machine takes several seconds, so the
  // default 5 s test timeout is the wrong bound for it.
  it('puts every catalog file in the pack list (npm pack --dry-run, offline)', {
    timeout: 60_000,
  }, () => {
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--offline'], {
      cwd: PACKAGE_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const packed = PackSchema.parse(JSON.parse(out)).flatMap((p) => p.files.map((f) => f.path))
    for (const rel of CATALOG_FILES) expect(packed, rel).toContain(rel)
  })

  // The package is also built as CommonJS (`dist/node.js`): its `import.meta.url` is rewritten
  // by the bundler, and a miss would make every Node reader serve English without a sound.
  // Only checkable once the package is built, so it is skipped on a bare local checkout; in CI a
  // missing build FAILS the spec (the run builds before it tests), it never skips silently.
  const builtNode = path.join(PACKAGE_DIR, 'dist', 'node.js')
  it.skipIf(!fs.existsSync(builtNode) && !process.env['CI'])(
    'reads Italian through the BUILT CommonJS entry (require, not source)',
    () => {
      // `require` answers `any`: typing the binding by the source entry is the contract check.
      const built: typeof import('../../node.js') = createRequire(import.meta.url)(builtNode)
      const italian = built.frameworkCatalogLookup('it')('caps', 'switch.noun')
      expect(italian).toBeTypeOf('string')
      expect(italian).not.toBe('Switch')
    },
  )
})
