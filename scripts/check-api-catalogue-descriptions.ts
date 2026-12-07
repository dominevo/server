#!/usr/bin/env tsx
/**
 * GUARD: every method in the API catalogue carries a description.
 *
 * The public MCP's `api_describe` replaces the source code an operator's
 * assistant never has: a method with an empty description is a method it has to
 * guess at. The description is the cap's own (`description:` option, else the
 * first JSDoc paragraph above the method — see `generate-method-descriptions.ts`).
 *
 * Today's gaps are pinned in `scripts/api-catalogue-descriptions-baseline.json`.
 * This guard REPORTS the count and FAILS only on a gap that is not in the
 * baseline (a NEW method without a description, or a described one that lost
 * it). A gap that was fixed is listed as stale so the baseline shrinks:
 * `npx tsx scripts/check-api-catalogue-descriptions.ts --update`.
 *
 * It reads the catalogue snapshot the generator wrote
 * (`packages/cli/src/api-catalogue/api-catalogue.snapshot.json`), so run
 * `npm run docs:generate` first when a cap changed.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(import.meta.dirname ?? __dirname, '..')
const CATALOGUE = path.join(ROOT, 'packages/cli/src/api-catalogue/api-catalogue.snapshot.json')
const BASELINE = path.join(ROOT, 'scripts/api-catalogue-descriptions-baseline.json')

export interface DescriptionGaps {
  readonly all: readonly string[]
  readonly added: readonly string[]
  readonly stale: readonly string[]
}

interface MethodLike {
  readonly path: string
  readonly description: string | null
}

/** Gaps in `methods`, split against the pinned baseline. */
export function compareGaps(
  methods: readonly MethodLike[],
  baseline: readonly string[],
): DescriptionGaps {
  const all = methods
    .filter((m) => m.description === null || m.description.trim() === '')
    .map((m) => m.path)
    .toSorted()
  const pinned = new Set(baseline)
  const current = new Set(all)
  return {
    all,
    added: all.filter((p) => !pinned.has(p)),
    stale: [...pinned].filter((p) => !current.has(p)).toSorted(),
  }
}

function readMethods(): readonly MethodLike[] {
  const raw: unknown = JSON.parse(fs.readFileSync(CATALOGUE, 'utf8'))
  const methods: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'methods') : null
  if (!Array.isArray(methods)) throw new Error(`${CATALOGUE} has no methods list`)
  return methods.flatMap((m: unknown): MethodLike[] => {
    if (typeof m !== 'object' || m === null) return []
    const methodPath: unknown = Reflect.get(m, 'path')
    const description: unknown = Reflect.get(m, 'description')
    if (typeof methodPath !== 'string') return []
    return [{ path: methodPath, description: typeof description === 'string' ? description : null }]
  })
}

function readBaseline(): readonly string[] {
  if (!fs.existsSync(BASELINE)) return []
  const raw: unknown = JSON.parse(fs.readFileSync(BASELINE, 'utf8'))
  const missing: unknown =
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'missing') : null
  return Array.isArray(missing) ? missing.filter((p): p is string => typeof p === 'string') : []
}

function main(): void {
  const gaps = compareGaps(readMethods(), readBaseline())
  if (process.argv.includes('--update')) {
    fs.writeFileSync(BASELINE, `${JSON.stringify({ missing: gaps.all }, null, 2)}\n`)
    console.log(`api-catalogue-descriptions: baseline written (${String(gaps.all.length)} gaps)`)
    return
  }
  console.log(
    `api-catalogue-descriptions: ${String(gaps.all.length)} method(s) without a description (baseline ${String(readBaseline().length)})`,
  )
  for (const p of gaps.stale) console.log(`  fixed, drop from the baseline (--update): ${p}`)
  if (gaps.added.length > 0) {
    console.error('\x1b[31m✘ new method(s) in the API catalogue without a description:\x1b[0m')
    for (const p of gaps.added) console.error(`    ${p}`)
    console.error(
      'Give each a `description:` on its method() in the *.cap.ts, or a JSDoc paragraph above it, then `npm run codegen`.',
    )
    process.exit(1)
  }
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? __filename)
) {
  main()
}
