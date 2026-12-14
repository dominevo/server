#!/usr/bin/env tsx
/**
 * A staged viewer web bundle must be SHIPPABLE (planning#1228): git ignores and
 * `npm pack` drops any `node_modules` path, so a bundle holding one reaches the
 * hub incomplete and the desktop OTA (all-or-nothing) never completes.
 *
 * Fails when a staged path has a `node_modules` segment, or when a path listed
 * in `viewer-manifest.json` is missing or has another size/sha256.
 *
 * Usage: npx tsx scripts/check-viewer-bundle-shippable.ts [dir…]
 * Default dirs: the orchestrator's assets/viewer and assets/viewer-desktop.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const ORCH = join(ROOT, 'packages/addon-pipeline-orchestrator/assets')

const TEXT_EXT = /\.(js|mjs|cjs|html|css|json|txt|map|webmanifest)$/i

function listFiles(dir: string, base: string = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory()
      ? listFiles(full, base)
      : [relative(base, full).split('\\').join('/')]
  })
}

export function checkBundleShippable(dir: string): string[] {
  const problems: string[] = []
  if (!existsSync(dir)) return problems
  for (const rel of listFiles(dir)) {
    if (rel.split('/').includes('node_modules'))
      problems.push(`${rel}: node_modules segment (dropped by git/npm pack)`)
    if (
      TEXT_EXT.test(rel) &&
      readFileSync(join(dir, rel), 'utf8').includes('assets/node_modules')
    ) {
      problems.push(
        `${rel}: still references assets/node_modules (the files it points at are not shipped)`,
      )
    }
  }
  const manifestPath = join(dir, 'viewer-manifest.json')
  if (existsSync(manifestPath)) {
    const manifest: {
      files?: { path: string; size?: number; sha256?: string }[]
    } = JSON.parse(readFileSync(manifestPath, 'utf8'))
    for (const f of manifest.files ?? []) {
      const full = join(dir, f.path)
      if (f.path.split('/').includes('node_modules'))
        problems.push(`${f.path}: manifest path has a node_modules segment`)
      if (!existsSync(full)) {
        problems.push(`${f.path}: listed in viewer-manifest.json but missing from the tree`)
        continue
      }
      const bytes = readFileSync(full)
      const digest = createHash('sha256').update(bytes).digest('hex')
      if (f.sha256 !== undefined && digest !== f.sha256)
        problems.push(`${f.path}: sha256 differs from viewer-manifest.json`)
    }
  }
  return problems
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const dirs =
    args.length > 0
      ? args.map((a) => resolve(a))
      : [join(ORCH, 'viewer'), join(ORCH, 'viewer-desktop')]
  let bad = 0
  for (const dir of dirs) {
    const problems = checkBundleShippable(dir)
    for (const p of problems.slice(0, 20)) console.error(`${relative(ROOT, dir)}: ${p}`)
    if (problems.length > 20) console.error(`… and ${problems.length - 20} more`)
    bad += problems.length
  }
  if (bad > 0) {
    console.error(
      'viewer bundle is NOT shippable: re-stage with packages/desktop/scripts/lib/relocate-vendor-assets.mjs',
    )
    process.exit(1)
  }
  console.log('viewer bundles shippable')
}
