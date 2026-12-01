/**
 * `dominevo.requires.server` derived from what an addon USES (planning#842).
 *
 * The incident: an agent lowered `requires.server` to `>=0.1.11` because the dev
 * hub ran ui-library 0.1.11 — a ui-library version read as a server version. The
 * addon then installed on hubs whose server closure pins an older ui-library
 * than the one it imports. The truth is in the registry: every
 * `@dominevo/server` release pins the framework packages it ships, so the lowest
 * server an addon runs on is the lowest release whose pins satisfy every floor
 * the addon declares.
 *
 * Pure functions plus an injectable {@link RegistryReader}; specs use a fake table.
 */
import { spawnSync } from 'node:child_process'
import { z } from 'zod'
import { compareVersions, minimumOf } from '../../packages/types/src/addon/package-requires.ts'

/** The framework packages a server release pins and an addon may depend on. */
export const FLOOR_PACKAGES: readonly string[] = [
  '@dominevo/types',
  '@dominevo/ui-library',
  '@dominevo/addon-admin-ui',
]

export interface ServerPins {
  readonly version: string
  /** Package name to the version the release pins (exact or ranged). */
  readonly pins: Readonly<Record<string, string>>
}

/** The registry, injectable: every published server release with its framework pins. */
export interface RegistryReader {
  serverReleases(): Promise<readonly ServerPins[]>
}

export type FloorSource =
  | 'peerDependencies'
  | 'dependencies'
  | 'devDependencies'
  | 'requires.addons'

export interface Floor {
  readonly packageName: string
  /** `X.Y.Z` — the lowest version of the package the addon accepts. */
  readonly version: string
  readonly source: FloorSource
}

const FIRST_VERSION = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/

/** The lowest version a range names, a prerelease tag kept (`^0.1.11`, `>=0.1.14`, `0.1.11-rc.1`); null for `*`, `latest`, `workspace:`, `^0.1`. */
export function floorOfRange(range: string): string | null {
  return FIRST_VERSION.exec(range)?.[0] ?? null
}

const DepsSchema = z.record(z.string(), z.string())
const ManifestSchema = z.object({
  peerDependencies: DepsSchema.optional(),
  dependencies: DepsSchema.optional(),
  devDependencies: DepsSchema.optional(),
  dominevo: z
    .object({ requires: z.object({ addons: DepsSchema.optional() }).partial().optional() })
    .partial()
    .optional(),
})

/**
 * What the addon needs of each framework package. The floor is its PEER range when
 * that names a version (a `*` peer names none); `dependencies`, then
 * `devDependencies`, only as the fallback, since a devDependency is a build-time
 * version. The admin UI floor the addon declares in `requires.addons` is a floor of
 * its own: the higher of the two wins.
 */
export function floorsOf(manifest: unknown): readonly Floor[] {
  const parsed = ManifestSchema.safeParse(manifest)
  if (!parsed.success) return []
  const m = parsed.data
  const out: Floor[] = []
  for (const packageName of FLOOR_PACKAGES) {
    const candidates: Floor[] = []
    for (const [source, deps] of installSources(m)) {
      const range = deps?.[packageName]
      const version = range === undefined ? null : floorOfRange(range)
      if (version !== null) {
        candidates.push({ packageName, version, source })
        break
      }
    }
    const declared = m.dominevo?.requires?.addons?.[packageName]
    const declaredVersion = declared === undefined ? null : floorOfRange(declared)
    if (declaredVersion !== null) {
      candidates.push({ packageName, version: declaredVersion, source: 'requires.addons' })
    }
    const highest = candidates.reduce<Floor | null>(
      (best, c) => (best === null || compareVersions(c.version, best.version) > 0 ? c : best),
      null,
    )
    if (highest !== null) out.push(highest)
  }
  return out
}

type Manifest = z.infer<typeof ManifestSchema>

function installSources(
  m: Manifest,
): readonly (readonly [FloorSource, Readonly<Record<string, string>> | undefined])[] {
  return [
    ['peerDependencies', m.peerDependencies],
    ['dependencies', m.dependencies],
    ['devDependencies', m.devDependencies],
  ]
}

const NO_VERSION_ON_PURPOSE = /^(?:\*|latest|next|x|workspace:.*|file:.*|link:.*)?$/

/**
 * A `@dominevo` range that names digits but no full version (`^0.1`): it cannot be
 * a floor, and silently dropping it would hide a floor. One note per range.
 */
export function unreadableRanges(manifest: unknown): readonly string[] {
  const parsed = ManifestSchema.safeParse(manifest)
  if (!parsed.success) return []
  const m = parsed.data
  const sources: readonly (readonly [string, Readonly<Record<string, string>> | undefined])[] = [
    ...installSources(m),
    ['requires.addons', m.dominevo?.requires?.addons],
  ]
  const out: string[] = []
  for (const [source, deps] of sources) {
    for (const packageName of FLOOR_PACKAGES) {
      const range = deps?.[packageName]
      if (range === undefined || NO_VERSION_ON_PURPOSE.test(range.trim())) continue
      if (floorOfRange(range) === null) {
        out.push(
          `${packageName} "${range}" (${source}) names no full X.Y.Z version — not read as a floor`,
        )
      }
    }
  }
  return out
}

function stable(releases: readonly ServerPins[]): readonly ServerPins[] {
  return releases
    .filter((r) => !r.version.includes('-'))
    .toSorted((a, b) => compareVersions(a.version, b.version))
}

/** The lowest stable server release whose pin of `floor.packageName` reaches the floor; null when none does. */
export function firstServerShipping(floor: Floor, releases: readonly ServerPins[]): string | null {
  for (const release of stable(releases)) {
    const pinned = floorOfRange(release.pins[floor.packageName] ?? '')
    if (pinned !== null && compareVersions(pinned, floor.version) >= 0) return release.version
  }
  return null
}

export interface FloorVerdict {
  readonly floor: Floor
  /** The first server shipping the floor; null when no release does (or none pins the package). */
  readonly firstServer: string | null
}

export interface RequiresDerivation {
  readonly verdicts: readonly FloorVerdict[]
  /** The highest first-server over every floor: the lowest honest `requires.server`. */
  readonly lowestServer: string | null
  /** The floor that sets {@link lowestServer}. */
  readonly binding: FloorVerdict | null
  /** Ranges that could not be read as a floor, named (see {@link unreadableRanges}). */
  readonly notes: readonly string[]
}

export function deriveRequires(
  floors: readonly Floor[],
  releases: readonly ServerPins[],
  notes: readonly string[] = [],
): RequiresDerivation {
  const verdicts = floors.map((floor) => ({
    floor,
    firstServer: firstServerShipping(floor, releases),
  }))
  let binding: FloorVerdict | null = null
  for (const v of verdicts) {
    if (v.firstServer === null) continue
    if (binding === null || compareVersions(v.firstServer, binding.firstServer ?? '0.0.0') > 0) {
      binding = v
    }
  }
  return { verdicts, lowestServer: binding?.firstServer ?? null, binding, notes }
}

export interface RequiresCheck {
  readonly status: 'pass' | 'fail' | 'skip'
  readonly lines: readonly string[]
}

/** `declared` is `dominevo.requires.server` (`>=X.Y.Z`) or undefined. */
export function judgeRequiresServer(
  declared: string | undefined,
  derivation: RequiresDerivation,
): RequiresCheck {
  const min = declared === undefined ? null : minimumOf(declared)
  if (min === null) return { status: 'fail', lines: ['dominevo.requires.server is missing'] }
  const unshipped = derivation.verdicts
    .filter((v) => v.firstServer === null)
    .map(
      (v) =>
        `no published @dominevo/server ships ${v.floor.packageName} >=${v.floor.version} yet (${v.floor.source}) — requires.server cannot be verified`,
    )
  const notes = derivation.notes
  const { binding, lowestServer } = derivation
  if (derivation.verdicts.length === 0) {
    return {
      status: 'skip',
      lines: ['the addon declares no @dominevo framework floor', ...notes],
    }
  }
  if (binding !== null && lowestServer !== null && compareVersions(min, lowestServer) < 0) {
    return {
      status: 'fail',
      lines: [
        `requires.server ${declared} is lower than the addon needs: ${binding.floor.packageName} >=${binding.floor.version} (${binding.floor.source}) first ships in @dominevo/server ${lowestServer}`,
        `fix: set dominevo.requires.server to ">=${lowestServer}" (a hub's ui-library version is not a server version)`,
        ...unshipped,
        ...notes,
      ],
    }
  }
  if (unshipped.length > 0) return { status: 'fail', lines: [...unshipped, ...notes] }
  return { status: 'pass', lines: [...notes] }
}

const NpmViewSchema = z.union([
  z.array(z.record(z.string(), z.unknown())),
  z.record(z.string(), z.unknown()),
])

/** Parse `npm view @dominevo/server@">=0" version dependencies.<pkg>… --json`. */
export function parseNpmView(raw: string): readonly ServerPins[] {
  const parsed = NpmViewSchema.parse(JSON.parse(raw))
  const rows = Array.isArray(parsed) ? parsed : [parsed]
  const out: ServerPins[] = []
  for (const row of rows) {
    const version = row['version']
    if (typeof version !== 'string') continue
    const pins: Record<string, string> = {}
    for (const name of FLOOR_PACKAGES) {
      const pin = row[`dependencies.${name}`]
      if (typeof pin === 'string') pins[name] = pin
    }
    out.push({ version, pins })
  }
  return out
}

/** What one `npm` run answered; `error` is set when it could not finish (spawn failure, timeout). */
export interface NpmRun {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
  readonly error?: Error
}

export type NpmRunner = (args: readonly string[], timeoutMs: number) => NpmRun

export const NPM_VIEW_TIMEOUT_MS = 60_000

function spawnNpm(args: readonly string[], timeoutMs: number): NpmRun {
  const r = spawnSync('npm', [...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: timeoutMs,
  })
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error }
}

/** The real registry, one `npm view` per run (cached by the caller holding the reader). */
export function npmRegistryReader(run: NpmRunner = spawnNpm): RegistryReader {
  let cached: Promise<readonly ServerPins[]> | null = null
  return {
    serverReleases() {
      cached ??= new Promise((resolve, reject) => {
        const fields = FLOOR_PACKAGES.map((n) => `dependencies.${n}`)
        const r = run(
          ['view', '@dominevo/server@>=0.1.0', 'version', ...fields, '--json'],
          NPM_VIEW_TIMEOUT_MS,
        )
        if (r.error !== undefined || r.status !== 0) {
          const why = r.error?.message ?? r.stderr.trim().slice(0, 200)
          reject(new Error(`npm view @dominevo/server failed: ${why}`))
          return
        }
        try {
          resolve(parseNpmView(r.stdout))
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      })
      return cached
    },
  }
}
