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
  callableThatLookDestructive,
  classifyMutation,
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
}

/** Count mutations per class and list the ones no class covers. */
export function classificationReport(
  methods: readonly MutationRef[],
  destructiveCallable: readonly string[] = callableThatLookDestructive(),
): ClassificationReport {
  const counts: Record<string, number> = {}
  const unclassified: string[] = []
  for (const m of methods) {
    if (m.kind !== 'mutation') continue
    const cls = classifyMutation(m.path).kind
    counts[cls] = (counts[cls] ?? 0) + 1
    if (cls === 'unclassified') unclassified.push(m.path)
  }
  return { counts, unclassified: unclassified.toSorted(), destructiveCallable }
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
  if (failed) process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? __filename)
) {
  main()
}
