#!/usr/bin/env tsx
/**
 * GUARD: every mutation in the API catalogue is classified for the public MCP's
 * `api_call` (`packages/develop/src/mcp/api-call-policy.ts`).
 *
 * An unclassified mutation is refused at runtime (default deny), so a new cap
 * method is never callable by accident; this guard makes the gap visible the day
 * the method lands, so somebody reads it and picks a class: `callable`,
 * `curated:<tool>`, `operator-only` or `blocked`. It also fails when a
 * `callable` entry reads as destructive (delete, remove, uninstall, restore…).
 *
 * It reads the catalogue snapshot the generator wrote
 * (`packages/cli/src/api-catalogue/api-catalogue.snapshot.json`), so run
 * `npm run docs:generate` first when a cap changed.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  callableThatAreBlocked,
  callableThatLookDestructive,
  classifyMutation,
  staleEntries,
} from '../packages/develop/src/mcp/api-call-policy.js'

const ROOT = path.resolve(import.meta.dirname ?? __dirname, '..')
const CATALOGUE = path.join(ROOT, 'packages/cli/src/api-catalogue/api-catalogue.snapshot.json')

export interface MutationRef {
  readonly path: string
  readonly kind: string
}

export interface ClassificationReport {
  readonly counts: Readonly<Record<string, number>>
  readonly unclassified: readonly string[]
  readonly destructiveCallable: readonly string[]
  /** Callable entries that a block rule refuses: the table contradicts itself. */
  readonly blockedCallable: readonly string[]
  /** Callable or curated entries missing from the catalogue (renamed or removed). */
  readonly stale: readonly string[]
}

/** The table checks, overridable so a spec can feed a broken table. */
export interface TableChecks {
  readonly destructiveCallable?: readonly string[]
  readonly blockedCallable?: readonly string[]
  readonly stale?: readonly string[]
}

/** Count mutations per class and list everything the table gets wrong. */
export function classificationReport(
  methods: readonly MutationRef[],
  checks: TableChecks = {},
): ClassificationReport {
  const counts: Record<string, number> = {}
  const unclassified: string[] = []
  const mutations = new Set<string>()
  for (const m of methods) {
    if (m.kind !== 'mutation') continue
    mutations.add(m.path)
    const cls = classifyMutation(m.path).kind
    counts[cls] = (counts[cls] ?? 0) + 1
    if (cls === 'unclassified') unclassified.push(m.path)
  }
  return {
    counts,
    unclassified: unclassified.toSorted(),
    destructiveCallable: checks.destructiveCallable ?? callableThatLookDestructive(),
    blockedCallable: checks.blockedCallable ?? callableThatAreBlocked(),
    stale: checks.stale ?? staleEntries(mutations),
  }
}

function readMethods(): readonly MutationRef[] {
  const raw: unknown = JSON.parse(fs.readFileSync(CATALOGUE, 'utf8'))
  const methods: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'methods') : null
  if (!Array.isArray(methods)) throw new Error(`${CATALOGUE} has no methods list`)
  return methods.flatMap((m: unknown): MutationRef[] => {
    if (typeof m !== 'object' || m === null) return []
    const methodPath: unknown = Reflect.get(m, 'path')
    const kind: unknown = Reflect.get(m, 'kind')
    return typeof methodPath === 'string' && typeof kind === 'string'
      ? [{ path: methodPath, kind }]
      : []
  })
}

function main(): void {
  const report = classificationReport(readMethods())
  console.log(`api-catalogue-classified: ${JSON.stringify(report.counts)}`)
  let failed = false
  if (report.unclassified.length > 0) {
    failed = true
    console.error('\x1b[31m✘ mutation(s) in the API catalogue with no api_call class:\x1b[0m')
    for (const p of report.unclassified) console.error(`    ${p}`)
    console.error(
      'Add the router (or the path) to packages/develop/src/mcp/api-call-policy.ts: operator-only unless you have reviewed it.',
    )
  }
  if (report.destructiveCallable.length > 0) {
    failed = true
    console.error('\x1b[31m✘ callable entries that read as destructive:\x1b[0m')
    for (const p of report.destructiveCallable) console.error(`    ${p}`)
  }
  if (report.blockedCallable.length > 0) {
    failed = true
    console.error('\x1b[31m✘ callable entries inside a blocked router or rule:\x1b[0m')
    for (const p of report.blockedCallable) console.error(`    ${p}`)
  }
  if (report.stale.length > 0) {
    failed = true
    console.error('\x1b[31m✘ table entries absent from the catalogue (renamed or removed?):\x1b[0m')
    for (const p of report.stale) console.error(`    ${p}`)
  }
  if (failed) process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? __filename)
) {
  main()
}
