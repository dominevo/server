/**
 * Which directories the agent scans for addons — decided as pure data.
 *
 * ── The single-copy collapse, finally on the agent ─────────────────────────
 * The hub stopped loading framework builtins from a physical
 * `<addonsDir>/@dominevo/server/system` on 2026-07-18: it loads them from the ACTIVE
 * CLOSURE it is itself running (`addon-registry.service.ts`, `loadFromAddonDir`
 * on the closure dir, then `loadFromDirectory(addonsDir, ['@dominevo/server'])`
 * so the copy is skipped). The reason is in that file's comment — *"that copy
 * drifted because no update channel refreshed it"*.
 *
 * The agent never got the change, and drifted exactly as predicted. Measured
 * 2026-08-11: agent-a carried `@dominevo/server/system@1.2.61` and macmini
 * `1.2.62` in their addon roots while both ran a `1.2.78` closure. Nothing
 * refreshed them, because `seedBuiltinsFromClosure` (now deleted) only wrote
 * the copy when it was ABSENT — a self-heal that guaranteed a copy existed and
 * never that it was current. It also contradicted
 * `AddonInstaller.shouldSkipClosureProvidedSeed`, which already refused to
 * plant that copy for this very reason.
 *
 * ── Why the skip is correctness, not tidiness ──────────────────────────────
 * `AddonLoader` keys its map on `declaration.id`, so loading the closure AND a
 * stale copy through one loader is not a duplicate — it is LAST-LOAD-WINS. The
 * builtins a node runs would depend on directory iteration order. The copy must
 * be skipped, not merely deprioritized.
 *
 * ── The fallback ──────────────────────────────────────────────────────────
 * If the closure cannot be resolved, the copy is NOT skipped and the node boots
 * from it. In a running agent this is near-impossible — `agent/main.ts`
 * statically imports `@dominevo/server`, so if the process exists the walk-up
 * resolves — but a node with neither source must fail through the D87 guard
 * (`assertRequiredInfraResolved`, which names every missing required cap),
 * never through a silent "no addon packages found" early return.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { AddonDeclaration } from '@dominevo/types'
import { readPackageManifestAddons, type GroupCandidate } from './agent-group-runner.js'
import { isDeployableToAgent, isIsolatedBuiltin } from '@dominevo/types'
import { readSupersededPackages, supersededReason } from '@dominevo/server/system'
import { foldedLeftoverReason, isFoldedLeftover, readPackageAddonIds } from '../folded-package.js'
import { LEGACY_SYSTEM_PACKAGE_NAME } from '../legacy-package-names.js'

/** The framework builtins package. Loaded from the closure, never from a copy. */
export const BUILTINS_PACKAGE = '@dominevo/server'

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

/**
 * The leftover rules for a scan, with the line each skip is logged by: a
 * package whose addon ids are all closure builtins, and a package whose addon
 * ids another installed package of its scope declares, with more (D1342).
 */
export interface FoldedScanRule {
  readonly builtinIds: ReadonlySet<string>
  readonly onSkip: (packageName: string, reason: string) => void
}

/**
 * May an addon of the CLOSURE be spawned as a runner on an agent? Only a builtin
 * that asks to be forked (`execution.isolate`) and whose placement allows
 * agents. `hub-forwarder` / `platform-probe` carry `execution` without
 * `isolate` and stay in-process infra.
 */
export function isAgentSpawnedBuiltin(decl: Pick<AddonDeclaration, 'execution'>): boolean {
  return isIsolatedBuiltin(decl) && isDeployableToAgent(decl)
}

/**
 * Every installed addon package under `addonsDir`, minus `skipPackages`.
 *
 * Matching mirrors `AddonLoader.loadFromDirectory`'s skip list exactly —
 * `<scope>/<name>` for a scoped directory, the bare name for a flat one — so
 * the hub and the agent exclude the same thing given the same list.
 */
export function resolveAddonPackageDirs(
  addonsDir: string,
  skipPackages: readonly string[] = [],
  folded?: FoldedScanRule,
): string[] {
  const dirs: string[] = []
  if (!fs.existsSync(addonsDir)) return dirs
  const skip = new Set(skipPackages)
  const isFolded = (packageName: string, dir: string): boolean => {
    if (folded === undefined) return false
    if (!isFoldedLeftover(packageName, readPackageAddonIds(dir), folded.builtinIds)) return false
    folded.onSkip(packageName, foldedLeftoverReason(packageName))
    return true
  }
  // Same rule as `AddonLoader.loadFromDirectory`: this scan hands single
  // directories to the loader, so the rule has to be applied here.
  const superseded = new Map(
    folded === undefined
      ? []
      : readSupersededPackages(addonsDir)
          .filter((pkg) => !skip.has(pkg.name) && !skip.has(pkg.by))
          .map((pkg) => [path.resolve(pkg.dir), pkg]),
  )
  const isSuperseded = (dir: string): boolean => {
    const pkg = superseded.get(path.resolve(dir))
    if (pkg === undefined) return false
    folded?.onSkip(pkg.name, supersededReason(pkg.name, pkg.by))
    return true
  }

  for (const name of fs.readdirSync(addonsDir)) {
    const full = path.join(addonsDir, name)
    if (name.startsWith('@') && isDir(full)) {
      // Scoped packages: @dominevo/addon-xyz
      for (const sub of fs.readdirSync(full)) {
        const subFull = path.join(full, sub)
        if (skip.has(`${name}/${sub}`)) continue
        if (isDir(subFull) && fs.existsSync(path.join(subFull, 'package.json'))) {
          if (isFolded(`${name}/${sub}`, subFull)) continue
          if (isSuperseded(subFull)) continue
          dirs.push(subFull)
        }
      }
    } else if (isDir(full) && fs.existsSync(path.join(full, 'package.json'))) {
      if (skip.has(name)) continue
      dirs.push(full)
    }
  }

  return dirs
}

/**
 * The ordered directory list `bootCoreAddons` loads, closure first.
 *
 * `closureSystemDir` is `resolveBuiltinsDir()` — null
 * only when the builtins are not resolvable from the running closure at all.
 */
export function planAgentAddonScan(
  addonsDir: string,
  closureSystemDir: string | null,
  folded?: FoldedScanRule,
): readonly string[] {
  if (closureSystemDir === null) {
    // No closure copy: fall back to whatever is on disk, including the
    // addon-root builtins, rather than booting with no infra at all.
    return resolveAddonPackageDirs(addonsDir, [], folded)
  }
  return [
    closureSystemDir,
    ...resolveAddonPackageDirs(addonsDir, [BUILTINS_PACKAGE, LEGACY_SYSTEM_PACKAGE_NAME], folded),
  ]
}

export interface ClosureCandidateSeam {
  readonly isLoaded: (addonId: string) => boolean
  /** The runner id — the caller derives it with `resolveRunnerId`, nothing here does. */
  readonly groupIdOf: (decl: AddonDeclaration) => string
}

/** Spawn candidates of the closure's builtins that an agent forks (see `isAgentSpawnedBuiltin`). */
export function planClosureBuiltinCandidates(
  closureDir: string | null,
  seam: ClosureCandidateSeam,
): GroupCandidate[] {
  if (closureDir === null) return []
  const manifest = readPackageManifestAddons(closureDir)
  if (manifest === null) return []
  const out: GroupCandidate[] = []
  for (const decl of manifest.declarations) {
    if (seam.isLoaded(decl.id)) continue
    if (!isAgentSpawnedBuiltin(decl)) continue
    out.push({
      groupId: seam.groupIdOf(decl),
      addonId: decl.id,
      addonDir: closureDir,
      version: decl.version ?? '0.0.0',
      packageName: manifest.packageName,
      packageVersion: manifest.packageVersion,
      packageDisplayName: manifest.packageDisplayName,
      capabilities: decl.capabilities ?? [],
    })
  }
  return out
}

/**
 * Closure builtins and addon-root packages may declare the same addon id (a
 * fold in flight). The closure builtin wins; the addon-root candidate is
 * skipped and `onDuplicate` says which.
 */
export function mergeClosureCandidates(
  closure: readonly GroupCandidate[],
  addonRoot: readonly GroupCandidate[],
  onDuplicate: (addonId: string, skippedDir: string) => void,
): GroupCandidate[] {
  const owned = new Set(closure.map((c) => c.addonId))
  const kept = addonRoot.filter((c) => {
    if (!owned.has(c.addonId)) return true
    onDuplicate(c.addonId, c.addonDir)
    return false
  })
  return [...closure, ...kept]
}
