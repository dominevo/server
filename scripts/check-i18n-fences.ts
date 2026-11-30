#!/usr/bin/env tsx
/**
 * The six pinned translation fences in one walk of the tree, for the
 * pre-commit run (D1110). Each fence is also its own script, with its rule in
 * the header and `--update` to lower its pin; this one only says WHICH fence a
 * staged change moved, in either direction, and names the script to run.
 *
 *   npx tsx scripts/check-i18n-fences.ts
 */
import { loadManifests } from './check-manifest-text-keyed.ts'
import { isEntryPoint, productSources, REPO_ROOT } from './i18n/lib/fence-runner.ts'
import { compareToBaseline, countByBucket, readBaseline } from './i18n/lib/ratchet.ts'
import {
  findAddonPageText,
  findInlineL10n,
  findUncodedErrors,
  findUnkeyedManifestText,
  findUnkeyedSchemaText,
  findUnlocalisedFormats,
  type FenceFinding,
} from './i18n/lib/text-fences.ts'

export interface FenceRun {
  readonly name: string
  readonly findings: readonly FenceFinding[]
}

export function runAllFences(root: string): readonly FenceRun[] {
  const sources = productSources(root)
  return [
    { name: 'check-schema-text-keyed', findings: findUnkeyedSchemaText(sources) },
    { name: 'check-user-error-coded', findings: findUncodedErrors(sources) },
    { name: 'check-no-inline-l10n', findings: findInlineL10n(sources) },
    { name: 'check-addon-page-i18n', findings: findAddonPageText(sources) },
    { name: 'check-admin-date-locale', findings: findUnlocalisedFormats(sources) },
    { name: 'check-manifest-text-keyed', findings: findUnkeyedManifestText(loadManifests(root)) },
  ]
}

function main(): void {
  let moved = 0
  for (const { name, findings } of runAllFences(REPO_ROOT)) {
    const verdict = compareToBaseline(
      countByBucket(findings.map((f) => f.bucket)),
      readBaseline(name),
    )
    if (verdict.grown.length === 0 && verdict.shrunk.length === 0) continue
    moved += 1
    for (const d of verdict.grown) {
      console.error(`${name}: ${d.bucket} grew to ${d.actual} (pinned ${d.pinned})`)
    }
    for (const d of verdict.shrunk) {
      console.error(`${name}: ${d.bucket} is down to ${d.actual} (pinned ${d.pinned})`)
    }
    console.error(
      `  npx tsx scripts/${name}.ts            # what was found, and the rule\n` +
        `  npx tsx scripts/${name}.ts --update   # lower the pin, when the count went down`,
    )
  }
  if (moved > 0) process.exit(1)
  console.log('check-i18n-fences: six translation fences at their pins')
}

if (isEntryPoint(import.meta.url)) main()
