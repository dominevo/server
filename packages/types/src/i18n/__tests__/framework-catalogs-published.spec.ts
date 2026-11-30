/**
 * The framework catalogs reach a node: `@dominevo/types` publishes `i18n/`
 * and exports `./i18n/*`. Without the `files` entry the hub closure ships no
 * Italian (D1112).
 */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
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

  it('puts every catalog file in the pack list (npm pack --dry-run, offline)', () => {
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--offline'], {
      cwd: PACKAGE_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const packed = PackSchema.parse(JSON.parse(out)).flatMap((p) => p.files.map((f) => f.path))
    for (const rel of CATALOG_FILES) expect(packed, rel).toContain(rel)
  })
})
