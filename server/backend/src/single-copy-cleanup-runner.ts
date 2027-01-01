/**
 * The one adapter that runs the post-boot single-copy sweep on BOTH roles.
 *
 * Operator, 2026-08-13: *"l'agente deve essere identico all'hub"* [the agent must be identical to the hub]. Two code
 * paths that must agree get one implementation — the hub calls this after its
 * boot-health confirmation, the agent after its first acked `registerNode`, and
 * neither owns a private idea of what may be deleted.
 *
 * Everything decidable lives in `single-copy-cleanup.ts` and is pure. This file
 * only reads the real world: the active-root env, where `@dominevo/server/system`
 * actually resolved, the effective `NODE_PATH`, and the disk.
 *
 * It never throws. A sweep that fails leaves a node with an extra directory; a
 * sweep that ends a process is an outage, and the copies it removes exist
 * precisely because a node once could not boot.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { AddonManifest, readSupersededPackages } from '@dominevo/server/system'
import {
  listScopedPackageDirs,
  readClosureBuiltinIds,
  readPackageAddonIds,
} from './folded-package.js'
import { resolveBuiltinsDir } from './core/addon/package-dir-utils.js'
import type { CleanupCandidate, CleanupResult } from './single-copy-cleanup.js'
import {
  discoverFoldedLeftovers,
  discoverRedundantCopies,
  discoverSupersededPackages,
  executeSingleCopyCleanup,
  formatCleanupPlan,
  isCleanupEnabled,
  planSingleCopyCleanup,
} from './single-copy-cleanup.js'

export interface CleanupRunnerOptions {
  readonly dataDir: string
  /** `DOMINEVO_ADDONS_DIR` — the ONE directory the loader reads. */
  readonly addonRoot: string
  /** One line per event. The caller decides whether that is a logger or console. */
  readonly log: (line: string) => void
  /**
   * The package this process serves an addon id from (`null`: from nowhere).
   * Without it a superseded package is reported and kept (D1342).
   */
  readonly servedBy?: (addonId: string) => string | null
}

const EMPTY_RESULT: CleanupResult = { removed: [], failed: [], refused: true }

/**
 * Discover, plan, report, sweep. Called only from a point where the role has
 * already confirmed its boot healthy — that confirmation IS the gate, and it is
 * re-stated as `bootHealthy: true` here so the pure planner can be exercised
 * from both sides in a test.
 */
export async function runSingleCopyCleanup(opts: CleanupRunnerOptions): Promise<CleanupResult> {
  return sweep(opts, () => [...redundantAndFolded(opts), ...supersededCandidates(opts)])
}

/**
 * The same sweep, for superseded packages alone. Run after an update whose new
 * runner came up: the package that took the ids over is then in place, and the
 * one it replaced need not wait for the next boot. Same gates, same report.
 */
export async function runSupersededPackageSweep(
  opts: CleanupRunnerOptions,
): Promise<CleanupResult> {
  return sweep(opts, () => supersededCandidates(opts))
}

/** Who can say which package serves an addon on this node, and when that changed. */
export interface ServedAddonsSource {
  /** The package this process serves `addonId` from; `null`: from nowhere. */
  servingPackageOf(addonId: string): string | null
  /** Be told each time a process of this node says which of its addons started. */
  onAddonsServed(listener: () => void): void
}

/** The sweeps `runCleanupAtHealthyBoot` drives; replaced in a test. */
export interface CleanupSweeps {
  readonly all: (opts: CleanupRunnerOptions) => Promise<CleanupResult>
  readonly superseded: (opts: CleanupRunnerOptions) => Promise<CleanupResult>
  /** Is a superseded package on disk at all? One read of the installed manifests. */
  readonly anySuperseded: (addonRoot: string) => boolean
}

const REAL_SWEEPS: CleanupSweeps = {
  all: (opts) => runSingleCopyCleanup(opts),
  superseded: (opts) => runSupersededPackageSweep(opts),
  anySuperseded: (addonRoot) => readSupersededPackages(addonRoot).length > 0,
}

/**
 * The sweep of BOTH roles at their healthy-boot moment, and what follows it.
 *
 * At that moment a runner may still be starting its addons, and a superseded
 * package whose replacement has not said it serves the moved ids is kept
 * (D1342). So the sweep of superseded packages runs again each time a process
 * says which addons it started, for as long as one is on disk: the folder goes
 * when its replacement is proved, with no timer and no second boot.
 */
export async function runCleanupAtHealthyBoot(
  opts: Omit<CleanupRunnerOptions, 'servedBy'>,
  source: ServedAddonsSource,
  sweeps: CleanupSweeps = REAL_SWEEPS,
): Promise<CleanupResult> {
  const withProof: CleanupRunnerOptions = {
    ...opts,
    servedBy: (addonId) => source.servingPackageOf(addonId),
  }
  // Listening starts BEFORE the first sweep: a process that reports while that
  // sweep is deleting may be the last one to report until the next boot.
  let running = true
  let again = false
  const drain = async (): Promise<void> => {
    running = true
    try {
      while (again) {
        again = false
        if (sweeps.anySuperseded(opts.addonRoot)) await sweeps.superseded(withProof)
      }
    } catch (err) {
      opts.log(
        `superseded-package sweep failed: ${err instanceof Error ? err.message : String(err)} — nothing was removed`,
      )
    } finally {
      running = false
    }
  }
  source.onAddonsServed(() => {
    again = true
    if (!running) void drain()
  })
  try {
    return await sweeps.all(withProof)
  } finally {
    void drain()
  }
}

function supersededCandidates(opts: CleanupRunnerOptions): readonly CleanupCandidate[] {
  return discoverSupersededPackages(readSupersededPackages(opts.addonRoot), {
    exists: (p) => fs.existsSync(p),
    readVersion: (dir) => readVersion(dir),
  })
}

function redundantAndFolded(opts: CleanupRunnerOptions): readonly CleanupCandidate[] {
  const closureBuiltinIds = readClosureBuiltinIds(resolveBuiltinsDir())
  const folded = discoverFoldedLeftovers(
    { addonRoot: opts.addonRoot, closureBuiltinIds },
    {
      exists: (p) => fs.existsSync(p),
      readVersion: (dir) => readVersion(dir),
      listScopedPackages: (root) => listScopedPackageDirs(root),
      readAddonIds: (dir) => readPackageAddonIds(dir),
    },
  )
  const redundant = discoverRedundantCopies(
    {
      dataDir: opts.dataDir,
      addonRoot: opts.addonRoot,
      closureProvides: (pkg) => {
        try {
          require.resolve(`${pkg}/package.json`)
          return true
        } catch {
          return false
        }
      },
    },
    {
      exists: (p) => fs.existsSync(p),
      readVersion: (dir) => readVersion(dir),
    },
  )

  return [...redundant, ...folded]
}

async function sweep(
  opts: CleanupRunnerOptions,
  discover: () => readonly CleanupCandidate[],
): Promise<CleanupResult> {
  try {
    if (!isCleanupEnabled(process.env)) {
      opts.log('single-copy cleanup disabled by DOMINEVO_SINGLE_COPY_CLEANUP — nothing removed')
      return EMPTY_RESULT
    }
    const candidates = discover()
    const plan = planSingleCopyCleanup({
      activeRoot: process.env['DOMINEVO_SERVER_ACTIVE_ROOT'] ?? null,
      closureResolvedFrom: resolveSystemPath(),
      bootHealthy: true,
      nodePathEntries: (process.env['NODE_PATH'] ?? '')
        .split(process.platform === 'win32' ? ';' : ':')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
      candidates,
      ...(opts.servedBy !== undefined ? { servedBy: opts.servedBy } : {}),
    })

    for (const line of formatCleanupPlan(plan)) opts.log(line)
    return await executeSingleCopyCleanup(
      plan,
      {
        exists: (p) => fs.existsSync(p),
        rename: (from, to) => fs.renameSync(from, to),
        remove: async (p) => {
          await fs.promises.rm(p, { recursive: true, force: true })
        },
        dropManifestRow: (pkg) => new AddonManifest(opts.addonRoot).remove(pkg),
      },
      opts.log,
    )
  } catch (err) {
    opts.log(
      `single-copy cleanup failed: ${err instanceof Error ? err.message : String(err)} — nothing was removed`,
    )
    return EMPTY_RESULT
  }
}

/** Where this process actually resolved `@dominevo/server/system`, or `null`. */
function resolveSystemPath(): string | null {
  try {
    return require.resolve('@dominevo/server/system/package.json')
  } catch {
    return null
  }
}

function readVersion(packageDir: string): string | null {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf-8'))
    const version =
      typeof raw === 'object' && raw !== null ? (raw as { version?: unknown }).version : undefined
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}
