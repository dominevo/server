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

const FIRST_VERSION = /\d+\.\d+\.\d+/

/** The lowest version a range names (`^0.1.11`, `>=0.1.14`, `0.1.3`); null for `*`, `latest`, `workspace:`. */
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
 * What the addon needs of each framework package: its peer floor when that names
 * a version, else the range it installs and builds against (`dependencies`, then
 * `devDependencies`), plus the admin UI floor it declares in `requires.addons`.
 * One floor per package: the highest of those it declares.
 */
export function floorsOf(manifest: unknown): readonly Floor[] {
  const parsed = ManifestSchema.safeParse(manifest)
  if (!parsed.success) return []
  const m = parsed.data
  const out: Floor[] = []
  for (const packageName of FLOOR_PACKAGES) {
    const candidates: Floor[] = []
    const sources: readonly [FloorSource, Readonly<Record<string, string>> | undefined][] = [
      ['peerDependencies', m.peerDependencies],
      ['dependencies', m.dependencies],
      ['devDependencies', m.devDependencies],
      ['requires.addons', m.dominevo?.requires?.addons],
    ]
    for (const [source, deps] of sources) {
      const range = deps?.[packageName]
      const version = range === undefined ? null : floorOfRange(range)
      if (version !== null) candidates.push({ packageName, version, source })
    }
    const highest = candidates.reduce<Floor | null>(
      (best, c) => (best === null || compareVersions(c.version, best.version) > 0 ? c : best),
      null,
    )
    if (highest !== null) out.push(highest)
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
}

export function deriveRequires(
  floors: readonly Floor[],
  releases: readonly ServerPins[],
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
  return { verdicts, lowestServer: binding?.firstServer ?? null, binding }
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
  const lines: string[] = []
  for (const v of derivation.verdicts) {
    if (v.firstServer === null) {
      lines.push(
        `${v.floor.packageName} >=${v.floor.version} (${v.floor.source}) is shipped by no published @dominevo/server — unverifiable, left out`,
      )
    }
  }
  const { binding, lowestServer } = derivation
  if (binding === null || lowestServer === null) {
    return {
      status: derivation.verdicts.length === 0 ? 'skip' : 'fail',
      lines:
        derivation.verdicts.length === 0
          ? ['the addon declares no @dominevo framework floor']
          : lines,
    }
  }
  if (compareVersions(min, lowestServer) < 0) {
    return {
      status: 'fail',
      lines: [
        `requires.server ${declared} is lower than the addon needs: ${binding.floor.packageName} >=${binding.floor.version} (${binding.floor.source}) first ships in @dominevo/server ${lowestServer}`,
        `fix: set dominevo.requires.server to ">=${lowestServer}" (a hub's ui-library version is not a server version)`,
        ...lines,
      ],
    }
  }
  return { status: 'pass', lines }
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

/** The real registry, one `npm view` per run (cached by the caller holding the reader). */
export function npmRegistryReader(): RegistryReader {
  let cached: Promise<readonly ServerPins[]> | null = null
  return {
    serverReleases() {
      cached ??= new Promise((resolve, reject) => {
        const fields = FLOOR_PACKAGES.map((n) => `dependencies.${n}`)
        const r = spawnSync(
          'npm',
          ['view', '@dominevo/server@>=0.1.0', 'version', ...fields, '--json'],
          { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
        )
        if (r.status !== 0) {
          reject(new Error(`npm view @dominevo/server failed: ${r.stderr.trim().slice(0, 200)}`))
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
