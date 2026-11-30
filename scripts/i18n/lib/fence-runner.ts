/**
 * What every pinned translation fence does once it has its findings: count them
 * per package, compare with the shrink-only baseline, print the ones behind a
 * bucket that grew.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { walkSources } from '../../lib/walk-sources.ts'
import { countByBucket, runRatchetGuard } from './ratchet.ts'
import type { FenceFinding, FenceSource } from './text-fences.ts'

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
)

export interface Fence {
  /** The guard's script name without extension. */
  readonly name: string
  /** One sentence: what a finding is and how to remove it. */
  readonly rule: string
  readonly findings: readonly FenceFinding[]
}

/** The product source the fences read: every package's `src` and the backend's. */
export function productSources(root: string): readonly FenceSource[] {
  return walkSources(root, ['packages', 'server/backend/src']).filter(
    (f) => f.rel.startsWith('server/') || /^packages\/[^/]+\/src\//.test(f.rel),
  )
}

export function describeFinding(finding: FenceFinding): string {
  return finding.line > 0
    ? `${finding.rel}:${finding.line}  ${finding.what}`
    : `${finding.rel}  ${finding.what}`
}

/** Runs the fence against its baseline and returns the process exit code. */
export function runFence(fence: Fence, argv: readonly string[]): number {
  return runRatchetGuard(
    {
      name: fence.name,
      rule: fence.rule,
      counts: countByBucket(fence.findings.map((f) => f.bucket)),
      detail: (bucket) => fence.findings.filter((f) => f.bucket === bucket).map(describeFinding),
    },
    argv,
  )
}

/** True when the module at `metaUrl` is the script being run, not an import. */
export function isEntryPoint(metaUrl: string): boolean {
  const entry = process.argv[1]
  return entry !== undefined && fileURLToPath(metaUrl) === path.resolve(entry)
}
