#!/usr/bin/env tsx
/**
 * The process-wide state of `@dominevo/types` lives in ONE built file that both
 * the root entry and `/addon` load (planning#1413).
 *
 * A core block is bundled against `dist/esm` and its three state modules (instance
 * switches, debug interest, log channel registry) are redirected to
 * `@dominevo/types/addon`, on the promise that `/addon` and the root share one
 * instance of each — so the wrapper's `BaseAddon` and the block see the same
 * switches. That promise holds only while the bundler puts each state module in a
 * chunk both entries import. It is a hashed chunk a bundler decides; a build
 * change that duplicated one into both entries would split the state with every
 * test green. This reads the BUILT `packages/types/dist` and fails when a state
 * marker is defined in more than one file, or in a file one entry does not load.
 *
 * Run: npx tsx scripts/check-types-state-chunk-shared.ts   (needs types built)
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { distClosure } from './check-runner-dist-barrel-free.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** One definition site per process-wide singleton the block redirect relies on: the accessor of
 *  each state module (it lives in the same built file as the state it reads). */
export const STATE_MARKERS: Readonly<Record<string, RegExp>> = {
  'instance switches': /\bfunction isInstanceOn\b/,
  'debug interest': /\bfunction getDebugInterest\b/,
  'log channel registry': /\bfunction getLogChannelRegistry\b/,
}

export interface StateChunkProblem {
  readonly marker: string
  readonly detail: string
}

export function stateChunkProblems(distDir: string): StateChunkProblem[] {
  const entries = ['index.mjs', 'addon.mjs'].map((f) => path.join(distDir, f))
  const closures = entries.map((e) => new Set(distClosure(e)))
  const everyFile = [...new Set(closures.flatMap((c) => [...c]))]
  const problems: StateChunkProblem[] = []
  for (const [marker, pattern] of Object.entries(STATE_MARKERS)) {
    const definers = everyFile.filter((f) => pattern.test(fs.readFileSync(f, 'utf-8')))
    if (definers.length !== 1) {
      problems.push({
        marker,
        detail: `defined in ${definers.length} built files (${definers.map((f) => path.basename(f)).join(', ') || 'none'}), expected exactly one`,
      })
      continue
    }
    const only = definers[0]!
    for (const [i, closure] of closures.entries()) {
      if (!closure.has(only)) {
        problems.push({
          marker,
          detail: `${path.basename(only)} is not loaded by ${path.basename(entries[i]!)}`,
        })
      }
    }
  }
  return problems
}

function main(): void {
  const distDir = path.join(ROOT, 'packages/types/dist')
  if (!fs.existsSync(path.join(distDir, 'addon.mjs'))) {
    console.error('check-types-state-chunk-shared: packages/types is not built — build it first')
    process.exit(1)
  }
  const problems = stateChunkProblems(distDir)
  if (problems.length === 0) {
    console.log(
      'types state chunk shared: every state module has one copy, loaded by root and /addon',
    )
    return
  }
  for (const p of problems) console.error(`  ${p.marker}: ${p.detail}`)
  console.error(
    '\ncheck-types-state-chunk-shared: root and @dominevo/types/addon no longer share one copy of the state a core block redirects to /addon (planning#1413)',
  )
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main()
}
