#!/usr/bin/env tsx
/**
 * npm run design:catalogue -- --update-manifest
 *
 * The design catalogue: every widget Dominevo draws, on every system, with its variants (planning#1716).
 */
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { readDashboardCode } from './code-registry.js'
import { DASHBOARD_MANIFEST_FILE, manifestText } from './dashboard-manifest.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const USAGE = 'usage: npm run design:catalogue -- --update-manifest'

function updateManifest(): void {
  writeFileSync(path.join(ROOT, DASHBOARD_MANIFEST_FILE), manifestText(readDashboardCode(ROOT)))
  console.log(`design:catalogue: ${DASHBOARD_MANIFEST_FILE} written from the code`)
}

function main(argv: readonly string[]): void {
  if (argv.length === 1 && argv[0] === '--update-manifest') return updateManifest()
  console.error(USAGE)
  process.exitCode = 2
}

main(process.argv.slice(2))
