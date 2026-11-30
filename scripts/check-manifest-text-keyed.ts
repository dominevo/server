#!/usr/bin/env tsx
/**
 * An addon's name and description travel with a catalog key (D863, D1111).
 *
 * The Addons page, the integration picker and the install dialog show the
 * `name` / `description` of each `dominevo.addons[]` entry of a package's
 * `package.json`. A finding is one of those texts with no
 * `manifest.<addon id>.name` / `manifest.<addon id>.description` key in the
 * package's English catalog (`i18n/en.json`; `packages/system/src/i18n/` for
 * the core package).
 *
 * The count is pinned per package and may only shrink
 * (`scripts/i18n/baselines/check-manifest-text-keyed.json`).
 *
 *   npx tsx scripts/check-manifest-text-keyed.ts            # judge the tree
 *   npx tsx scripts/check-manifest-text-keyed.ts --update   # lower the pin after a migration
 */
import * as fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { isEntryPoint, REPO_ROOT, runFence } from './i18n/lib/fence-runner.ts'
import { findUnkeyedManifestText, type ManifestSource } from './i18n/lib/text-fences.ts'

const SERVER_PACKAGE = 'packages/system'

const PackageManifestSchema = z.object({
  dominevo: z
    .object({
      addons: z
        .array(
          z.object({
            id: z.string(),
            name: z.string().optional(),
            description: z.string().optional(),
          }),
        )
        .optional(),
    })
    .optional(),
})

const CatalogSchema = z.record(z.string(), z.string())

function catalogKeysOf(root: string, pkg: string): ReadonlySet<string> {
  const dir = pkg === SERVER_PACKAGE ? 'src/i18n' : 'i18n'
  const file = path.join(root, pkg, dir, 'en.json')
  if (!fs.existsSync(file)) return new Set()
  const parsed = CatalogSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')))
  return new Set(parsed.success ? Object.keys(parsed.data) : [])
}

export function loadManifests(root: string): readonly ManifestSource[] {
  const out: ManifestSource[] = []
  for (const name of fs.readdirSync(path.join(root, 'packages')).toSorted()) {
    const file = path.join(root, 'packages', name, 'package.json')
    if (!fs.existsSync(file)) continue
    const manifest = PackageManifestSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
    const addons = manifest.dominevo?.addons ?? []
    if (addons.length === 0) continue
    const pkg = `packages/${name}`
    out.push({ pkg, addons, catalogKeys: catalogKeysOf(root, pkg) })
  }
  return out
}

function main(): void {
  process.exit(
    runFence(
      {
        name: 'check-manifest-text-keyed',
        rule: 'an addon name or description without a manifest.<id>.* key in the package catalog; add the key in every language:',
        findings: findUnkeyedManifestText(loadManifests(REPO_ROOT)),
      },
      process.argv.slice(2),
    ),
  )
}

if (isEntryPoint(import.meta.url)) main()
