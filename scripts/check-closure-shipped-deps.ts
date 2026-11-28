#!/usr/bin/env tsx
/**
 * A package the server closure ships must not be silently re-copied into an
 * addon — and a runtime-dependency declaration that installs nothing is rot.
 *
 * ## The failure this catches
 *
 * D343: the installer replaces every top-level `node_modules` entry the server
 * closure serves at a COMPATIBLE version with a symlink into the closure —
 * measured live 2026-09-04/05, that took `/data/addons` from 196 MB to 74.8 MB.
 * The link happens only when the closure version satisfies the addon tree's
 * recorded ranges under the deliberately conservative parser in
 * `closure-dedupe.ts` (exact / caret / tilde; everything else refuses).
 *
 * Which means a single character in an addon manifest can silently undo the
 * whole mechanism for that addon: declare `werift: ">=0.22"` instead of
 * `^0.22.9` and the parser refuses, npm materialises a full private copy on
 * every node, and nothing in CI ever says so — the runtime log line
 * ("kept own copy where the closure version is incompatible") fires on the hub,
 * not in review. This guard makes that copy an EXPLICIT decision instead of an
 * accident.
 *
 * ## What it checks
 *
 * For every addon workspace package (has `dominevo.addons`, not
 * `dominevo.system`), for every name in `dominevo.runtimeDependencies`:
 *
 *  1. The name must carry an installable range (in `dependencies` or
 *     `peerDependencies` — mirroring `stripBundledDeps`, which keeps only
 *     those). A runtime dep with NO range is DEAD: npm installs nothing for
 *     it, the addon only works because vite happened to inline the library.
 *     Known offenders live in `closure-deps-baseline.json` (ratchet: fixing
 *     one means removing it there, adding one fails).
 *  2. If the server closure ships the package (transitive dependency set of
 *     `server/backend/package.json` resolved through `package-lock.json`),
 *     the declared range must ACCEPT the closure's version under the REAL
 *     parser (`closureSatisfiesRange`, imported — not a reimplementation), so
 *     the installer links instead of copying. A deliberate divergence must be
 *     declared in the addon manifest as
 *     `dominevo.closureDivergent: { "<name>": "<why>" }` — that is the line
 *     an operator reads to learn WHY this addon carries its own copy.
 *  3. A `closureDivergent` entry that is no longer divergent (range now
 *     compatible, or the closure no longer ships the package) is stale and
 *     fails — an exemption nothing needs anymore reads as verification.
 *
 * ## Honest limits
 *
 * The closure set is derived from THIS repo's lockfile; the hub resolves the
 * published `@dominevo/server` fresh at install time, so versions can drift
 * between a release and the next lockfile update (measured: the hub closure
 * carries `mediabunny@1.55.7` that this lockfile no longer reaches). The
 * guard therefore proves coherence of what the repo SHIPS, and the runtime
 * dedupe remains the final authority on what actually links. Transitive deps
 * of an addon's own libraries (e.g. nodelink-js → zod@^3) are NOT flagged:
 * the addon does not declare them, and the runtime keep is correct there.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { closureSatisfiesRange } from '../packages/system/src/kernel/deps/closure-dedupe.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE_PATH = path.join(ROOT, 'scripts', 'closure-deps-baseline.json')

interface LockEntry {
  readonly version?: string
  readonly link?: boolean
  readonly resolved?: string
  readonly dependencies?: Readonly<Record<string, string>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
}

type LockPackages = Readonly<Record<string, LockEntry>>

interface Baseline {
  readonly deadRuntimeDependencies: Readonly<Record<string, readonly string[]>>
}

function readJson(filePath: string): unknown {
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as unknown
}

/**
 * Resolve `name` from lockfile position `baseKey` the way node does: nearest
 * `node_modules` first, then each ancestor up to the root. Follows workspace
 * `link` entries to their target.
 */
function resolveLockKey(pkgs: LockPackages, baseKey: string, name: string): string | null {
  let base = baseKey
  for (;;) {
    const candidate = base === '' ? `node_modules/${name}` : `${base}/node_modules/${name}`
    const entry = pkgs[candidate]
    if (entry !== undefined) {
      if (entry.link === true && entry.resolved !== undefined && pkgs[entry.resolved]) {
        return entry.resolved
      }
      return candidate
    }
    if (base === '') return null
    const idx = base.lastIndexOf('/node_modules/')
    base = idx >= 0 ? base.slice(0, idx) : ''
  }
}

interface ReachablePackage {
  readonly key: string
  readonly version: string
}

/**
 * BFS the closure's dependency graph from `server/backend`, per the lockfile.
 * Returns name → every reachable lockfile entry for it. `@dominevo/*`
 * workspace packages are traversed (their deps ride in the closure) but not
 * reported.
 */
function computeClosureReachable(pkgs: LockPackages): Map<string, ReachablePackage[]> {
  const startKey = 'server/backend'
  const start = pkgs[startKey]
  if (start === undefined) {
    throw new Error(`package-lock.json has no "${startKey}" workspace entry`)
  }
  const reachable = new Map<string, ReachablePackage[]>()
  const visited = new Set<string>()
  const queue: { contextKey: string; name: string }[] = []
  const enqueueDeps = (contextKey: string, entry: LockEntry): void => {
    for (const deps of [entry.dependencies, entry.optionalDependencies, entry.peerDependencies]) {
      if (deps === undefined) continue
      for (const name of Object.keys(deps)) queue.push({ contextKey, name })
    }
  }
  enqueueDeps(startKey, start)
  while (queue.length > 0) {
    const item = queue.shift()
    if (item === undefined) break
    const key = resolveLockKey(pkgs, item.contextKey, item.name)
    if (key === null) continue
    if (visited.has(`${item.name}\u0000${key}`)) continue
    visited.add(`${item.name}\u0000${key}`)
    const entry = pkgs[key]
    if (entry === undefined) continue
    if (!item.name.startsWith('@dominevo/') && entry.version !== undefined) {
      const list = reachable.get(item.name)
      if (list === undefined) reachable.set(item.name, [{ key, version: entry.version }])
      else if (!list.some((r) => r.key === key)) list.push({ key, version: entry.version })
    }
    enqueueDeps(key, entry)
  }
  return reachable
}

/**
 * The version that wins top-level hoisting in an installed closure: the
 * root-level entry when reachable, else the shallowest reachable path
 * (deterministic tie-break by key).
 */
function hoistWinner(name: string, entries: readonly ReachablePackage[]): string {
  const root = entries.find((e) => e.key === `node_modules/${name}`)
  if (root !== undefined) return root.version
  const depth = (key: string): number => key.split('/node_modules/').length
  const sorted = [...entries].sort(
    (a, b) => depth(a.key) - depth(b.key) || (a.key < b.key ? -1 : 1),
  )
  const first = sorted[0]
  if (first === undefined) throw new Error(`hoistWinner(${name}) called with no entries`)
  return first.version
}

interface AddonManifest {
  readonly name: string
  readonly dir: string
  readonly runtimeDependencies: readonly string[]
  readonly nativeDependencyNames: ReadonlySet<string>
  readonly closureDivergent: Readonly<Record<string, string>>
  /** name → declared range; `dependencies` wins over `peerDependencies`. */
  readonly ranges: ReadonlyMap<string, string>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readAddonManifest(dir: string): AddonManifest | null {
  const pkgPath = path.join(dir, 'package.json')
  if (!fs.existsSync(pkgPath)) return null
  const raw = asRecord(readJson(pkgPath))
  if (raw === null || typeof raw['name'] !== 'string') return null
  const dominevo = asRecord(raw['dominevo'])
  if (dominevo === null || !Array.isArray(dominevo['addons'])) return null
  if (dominevo['system'] === true) return null
  const runtimeDependencies = Array.isArray(dominevo['runtimeDependencies'])
    ? dominevo['runtimeDependencies'].filter((n): n is string => typeof n === 'string')
    : []
  const nativeDeps = asRecord(dominevo['nativeDependencies'])
  const divergentRaw = asRecord(dominevo['closureDivergent'])
  const closureDivergent: Record<string, string> = {}
  if (divergentRaw !== null) {
    for (const [name, reason] of Object.entries(divergentRaw)) {
      if (typeof reason === 'string' && reason.trim().length > 0) closureDivergent[name] = reason
    }
  }
  const ranges = new Map<string, string>()
  for (const field of ['dependencies', 'peerDependencies'] as const) {
    const deps = asRecord(raw[field])
    if (deps === null) continue
    for (const [name, range] of Object.entries(deps)) {
      if (name.startsWith('@dominevo/')) continue
      if (typeof range === 'string' && !ranges.has(name)) ranges.set(name, range)
    }
  }
  return {
    name: raw['name'],
    dir,
    runtimeDependencies,
    nativeDependencyNames: new Set(nativeDeps === null ? [] : Object.keys(nativeDeps)),
    closureDivergent,
    ranges,
  }
}

function main(): void {
  const lock = asRecord(readJson(path.join(ROOT, 'package-lock.json')))
  const pkgs = lock === null ? null : asRecord(lock['packages'])
  if (pkgs === null) {
    console.error('check-closure-shipped-deps: package-lock.json has no "packages" map')
    process.exit(1)
  }
  const baseline = readJson(BASELINE_PATH) as Baseline
  const reachable = computeClosureReachable(pkgs as LockPackages)

  const packagesDir = path.join(ROOT, 'packages')
  const addons: AddonManifest[] = []
  for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const manifest = readAddonManifest(path.join(packagesDir, entry.name))
    if (manifest !== null) addons.push(manifest)
  }

  const violations: string[] = []
  const baselineUsed = new Map<string, Set<string>>()

  for (const addon of addons) {
    const divergentUsed = new Set<string>()
    for (const dep of addon.runtimeDependencies) {
      if (addon.nativeDependencyNames.has(dep)) continue
      const range = addon.ranges.get(dep)
      if (range === undefined) {
        const allowed = baseline.deadRuntimeDependencies[addon.name]?.includes(dep) === true
        if (allowed) {
          let used = baselineUsed.get(addon.name)
          if (used === undefined) baselineUsed.set(addon.name, (used = new Set()))
          used.add(dep)
          console.log(
            `  baseline: ${addon.name} — runtimeDependencies names "${dep}" with no installable range (known rot; remove the entry or declare a range, then drop it from closure-deps-baseline.json)`,
          )
        } else {
          violations.push(
            `${addon.name} — dominevo.runtimeDependencies names "${dep}" but neither dependencies nor peerDependencies declares a range: stripBundledDeps drops it, npm installs NOTHING for it. Either declare the range or delete the dead entry.`,
          )
        }
        continue
      }
      const closureEntries = reachable.get(dep)
      if (closureEntries === undefined) continue // closure does not ship it — self-carrying is the design
      const closureVersion = hoistWinner(dep, closureEntries)
      if (closureSatisfiesRange(range, closureVersion)) {
        if (dep in addon.closureDivergent) divergentUsed.add(dep) // will be reported stale below
        continue
      }
      if (addon.closureDivergent[dep] !== undefined) {
        console.log(
          `  declared divergence: ${addon.name} carries its own "${dep}" (range ${range} vs closure ${closureVersion}) — ${addon.closureDivergent[dep]}`,
        )
        continue
      }
      violations.push(
        `${addon.name} — "${dep}@${range}" refuses the closure's ${closureVersion}, so every node materialises a private copy instead of a link (D343). Align the range with the closure, or declare it: dominevo.closureDivergent: { "${dep}": "<why this addon needs its own copy>" }.`,
      )
    }
    for (const dep of Object.keys(addon.closureDivergent)) {
      const range = addon.ranges.get(dep)
      const closureEntries = reachable.get(dep)
      const stillDivergent =
        range !== undefined &&
        closureEntries !== undefined &&
        !closureSatisfiesRange(range, hoistWinner(dep, closureEntries))
      if (!stillDivergent) {
        violations.push(
          `${addon.name} — dominevo.closureDivergent["${dep}"] is STALE (${
            closureEntries === undefined
              ? 'the closure no longer ships it'
              : range === undefined
                ? 'no installable range declares it'
                : 'the declared range now accepts the closure version'
          }). Remove the exemption.`,
        )
      }
    }
  }

  // Baseline ratchet: an entry nothing needed anymore must be removed.
  for (const [addonName, deps] of Object.entries(baseline.deadRuntimeDependencies)) {
    const used = baselineUsed.get(addonName) ?? new Set<string>()
    for (const dep of deps) {
      if (!used.has(dep)) {
        violations.push(
          `closure-deps-baseline.json — stale entry ${addonName} → "${dep}": no longer a dead runtime dependency. Remove it so the ratchet holds.`,
        )
      }
    }
  }

  console.log(
    `check-closure-shipped-deps: ${addons.length} addon manifest(s), ${reachable.size} closure-shipped package(s) considered`,
  )
  if (violations.length > 0) {
    console.error('\ncheck-closure-shipped-deps FAILED:\n')
    for (const v of violations) console.error(`  ✗ ${v}\n`)
    process.exit(1)
  }
  console.log('check-closure-shipped-deps: OK')
}

main()
