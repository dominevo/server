/**
 * The shrink-only baseline the translation guards share (i18n plan, section 4).
 *
 * A guard counts its findings per BUCKET (a file or a package) and compares
 * them with `scripts/i18n/baselines/<guard>.json`. The comparison is exact in
 * both directions:
 *
 *  - a bucket above its pin, or a bucket the baseline does not name, is a NEW
 *    finding: the guard fails;
 *  - a bucket below its pin is slack somebody could regress into: the guard
 *    fails until the baseline is rewritten (`--update`), so a migration commit
 *    carries its own lower pin.
 *
 * `--update` writes only when nothing grew, except the very first time: a
 * guard with no baseline file yet pins what it finds. A count that must rise
 * later is edited by hand in the JSON, where a reviewer sees it.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { z } from 'zod'

const BaselineSchema = z.record(z.string().min(1), z.number().int().positive())

export type RatchetBaseline = z.infer<typeof BaselineSchema>

export interface RatchetDelta {
  readonly bucket: string
  readonly pinned: number
  readonly actual: number
}

export interface RatchetVerdict {
  readonly grown: readonly RatchetDelta[]
  readonly shrunk: readonly RatchetDelta[]
  readonly total: number
}

export interface RatchetGuard {
  /** The guard's script name without extension; also the baseline file name. */
  readonly name: string
  /** One sentence: what a finding is and how to remove it. */
  readonly rule: string
  readonly counts: ReadonlyMap<string, number>
  /** Lines to print under a bucket that grew, when the guard has them. */
  readonly detail?: (bucket: string) => readonly string[]
}

export const BASELINE_DIR = path.resolve(import.meta.dirname, '..', 'baselines')

export function baselinePath(name: string): string {
  return path.join(BASELINE_DIR, `${name}.json`)
}

export function readBaseline(name: string): RatchetBaseline {
  const file = baselinePath(name)
  if (!fs.existsSync(file)) return {}
  return BaselineSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
}

export function countByBucket(buckets: Iterable<string>): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const bucket of buckets) counts.set(bucket, (counts.get(bucket) ?? 0) + 1)
  return counts
}

export function compareToBaseline(
  counts: ReadonlyMap<string, number>,
  pinned: RatchetBaseline,
): RatchetVerdict {
  const grown: RatchetDelta[] = []
  const shrunk: RatchetDelta[] = []
  let total = 0
  const buckets = new Set([...counts.keys(), ...Object.keys(pinned)])
  for (const bucket of [...buckets].toSorted()) {
    const actual = counts.get(bucket) ?? 0
    const then = pinned[bucket] ?? 0
    total += actual
    if (actual > then) grown.push({ bucket, pinned: then, actual })
    else if (actual < then) shrunk.push({ bucket, pinned: then, actual })
  }
  return { grown, shrunk, total }
}

export function serialiseBaseline(counts: ReadonlyMap<string, number>): string {
  const next: Record<string, number> = {}
  for (const bucket of [...counts.keys()].toSorted()) {
    const n = counts.get(bucket) ?? 0
    if (n > 0) next[bucket] = n
  }
  return `${JSON.stringify(next, null, 2)}\n`
}

/** Runs a guard against its baseline and returns the process exit code. */
export function runRatchetGuard(guard: RatchetGuard, argv: readonly string[]): number {
  const verdict = compareToBaseline(guard.counts, readBaseline(guard.name))
  if (argv.includes('--update')) {
    const firstPin = !fs.existsSync(baselinePath(guard.name))
    if (verdict.grown.length > 0 && !firstPin) {
      console.error(`${guard.name}: --update refused, a bucket grew (the baseline only shrinks):`)
      for (const d of verdict.grown) console.error(`  ${d.bucket}: ${d.pinned} -> ${d.actual}`)
      return 1
    }
    fs.mkdirSync(BASELINE_DIR, { recursive: true })
    fs.writeFileSync(baselinePath(guard.name), serialiseBaseline(guard.counts))
    console.log(`${guard.name}: baseline written, ${verdict.total} pinned`)
    return 0
  }
  if (verdict.grown.length === 0 && verdict.shrunk.length === 0) {
    console.log(`${guard.name}: ${verdict.total} pinned, nothing new`)
    return 0
  }
  if (verdict.grown.length > 0) {
    console.error(`${guard.name}: ${guard.rule}`)
    for (const d of verdict.grown) {
      console.error(`  ${d.bucket}: ${d.actual} (pinned ${d.pinned})`)
      for (const line of guard.detail?.(d.bucket) ?? []) console.error(`    ${line}`)
    }
  }
  if (verdict.shrunk.length > 0) {
    console.error(
      `${guard.name}: the baseline is above the tree; lower it in the same commit ` +
        `(npx tsx scripts/${guard.name}.ts --update):`,
    )
    for (const d of verdict.shrunk) console.error(`  ${d.bucket}: ${d.actual} (pinned ${d.pinned})`)
  }
  return 1
}
