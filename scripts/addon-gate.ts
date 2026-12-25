#!/usr/bin/env tsx
/**
 * `npm run addon:gate -- --root <addon dir> [--hub <url>] [--json]` — the repo's
 * rules, run against an addon developed in its OWN repository (planning#842).
 *
 * One line per check — `pass`, `FAIL` (with file:line) or `skip` (with the
 * reason) — in a fixed order; exit 1 on any FAIL. The checks reuse the guards in
 * `scripts/` through their pure per-file functions; nothing is copied. Nothing is
 * written to the addon.
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { z } from 'zod'
import { connectHub } from '../packages/develop/src/mcp/hub-connection.ts'
import { compareVersions, minimumOf } from '../packages/types/src/addon/package-requires.ts'
import { findUndeclaredSecretFields } from './check-secret-fields-declared.ts'
import { findRawSecretReads } from './check-no-raw-secret-read.ts'
import { findClientSecrets } from './check-no-client-secrets.ts'
import { missingDeclarations } from './check-requires-declared.ts'
import { discoverExternalEntries } from './check-addon-dist-footprint.ts'
import {
  barrelImportFindings,
  castFindings,
  consoleFindings,
  hasUnreleasedEntry,
  LEAN_ENTRIES,
  leanAddonExports,
  linksIntoRoot,
  loggerTagFindings,
  sourceFilesOf,
  type GateFinding,
} from './lib/addon-gate-checks.ts'
import { parityProblems } from './lib/addon-i18n-parity.ts'
import {
  deriveRequires,
  floorsOf,
  judgeRequiresServer,
  unreadableRanges,
  npmRegistryReader,
  type RegistryReader,
} from './lib/addon-requires.ts'
import { parseRootFlag, RootFlagError } from './lib/root-flag.ts'

const REPO = path.resolve(import.meta.dirname, '..')

export type GateStatus = 'pass' | 'FAIL' | 'skip'

export interface GateLine {
  readonly name: string
  readonly status: GateStatus
  /** Findings (`file:line message`) for a FAIL, the reason for a skip. */
  readonly details: readonly string[]
}

export interface ToolResult {
  readonly status: number
  readonly output: string
}

/** Everything that touches the world, injectable. */
export interface GateDeps {
  readonly registry: RegistryReader
  /** The target hub's running server version; absent = no `--hub`. */
  readonly hubVersion: ((hubUrl: string) => Promise<string | null>) | undefined
  /** Run a repo tool (`tsx scripts/...`, `biome`) and return its exit status and output. */
  readonly runTool: (args: readonly string[]) => ToolResult
  /** `<checkout>/packages`, where a link into the addon would be refused. */
  readonly packagesDir: string
  /** Each name a lean entry of `@dominevo/types` exports, with that entry. */
  readonly leanExports: ReadonlyMap<string, string>
  /** Did `src` change since the last release? null = not a git checkout. */
  readonly srcChanged: (root: string) => boolean | null
}

const PackageSchema = z.object({
  name: z.string().optional(),
  private: z.boolean().optional(),
  dominevo: z.record(z.string(), z.unknown()).optional(),
})
const RequiresServerSchema = z.object({
  dominevo: z
    .object({ requires: z.object({ server: z.string().optional() }).optional() })
    .optional(),
})

function readManifest(root: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
}

function rel(root: string, file: string): string {
  return path.isAbsolute(file) ? path.relative(root, file) : file
}

function lines(root: string, findings: readonly GateFinding[]): string[] {
  return findings.map((f) => `${rel(root, f.file)}:${f.line} ${f.message}`)
}

function result(name: string, details: readonly string[]): GateLine {
  return { name, status: details.length === 0 ? 'pass' : 'FAIL', details }
}

function skip(name: string, reason: string): GateLine {
  return { name, status: 'skip', details: [reason] }
}

function eachSource(
  root: string,
  fn: (file: string, text: string) => readonly GateFinding[],
): readonly GateFinding[] {
  return sourceFilesOf(root).flatMap((abs) =>
    fn(path.relative(root, abs), fs.readFileSync(abs, 'utf8')),
  )
}

function secretsCheck(root: string): GateLine {
  const found: string[] = []
  for (const f of eachSource(root, (file, text) =>
    findUndeclaredSecretFields(file, text).map((u) => ({
      file: u.file,
      line: 0,
      message: `'${u.key}' (${u.kind}) looks like a credential but is not declared secret`,
    })),
  )) {
    found.push(`${f.file} ${f.message}`)
  }
  found.push(
    ...lines(
      root,
      eachSource(root, (file, text) =>
        findRawSecretReads(file, text).map((r) => ({
          file: r.file,
          line: r.line,
          message: `[${r.rule}] \`${r.text}\` reads settings through a marker-bearing view`,
        })),
      ),
    ),
  )
  const files = [...sourceFilesOf(root), path.join(root, 'package.json')]
  for (const abs of files) {
    for (const f of findClientSecrets(path.relative(root, abs), fs.readFileSync(abs, 'utf8'))) {
      found.push(`${f.file}:${f.line} client-secret-shaped value [${f.pattern}] (not printed)`)
    }
  }
  return result('secret fields declared, no raw secret read, no client secret', found)
}

function findCatalogDir(root: string): string | null {
  for (const dir of [path.join(root, 'i18n'), path.join(root, 'src', 'i18n')]) {
    if (fs.existsSync(path.join(dir, 'en.json'))) return dir
  }
  return null
}

function i18nCheck(root: string): GateLine {
  const name = 'i18n parity (en/it keys, placeholders, plurals, literal keys)'
  const dir = findCatalogDir(root)
  if (dir === null) return skip(name, 'no i18n/en.json (or src/i18n/en.json) in the addon')
  const p = parityProblems(dir, path.join(root, 'src'))
  const at = path.relative(root, dir)
  return result(
    name,
    [...p.keys, ...p.drift, ...p.plural, ...p.unknown].map((m) => `${at}: ${m}`),
  )
}

function manifestCheck(root: string): GateLine {
  const name = 'manifest key `dominevo`, dominevo.requires.server declared'
  const pkg = PackageSchema.parse(readManifest(root))
  const found: string[] = []
  if (found.length === 0 && pkg.dominevo === undefined) {
    found.push('package.json has no `dominevo` manifest key')
  }
  if (found.length === 0) {
    for (const m of missingDeclarations([
      {
        dir: '.',
        name: pkg.name ?? '.',
        private: pkg.private === true,
        dominevo: pkg.dominevo ?? null,
      },
    ])) {
      found.push(`package.json ${m}`)
    }
  }
  return result(name, found)
}

async function requiresCheck(root: string, deps: GateDeps): Promise<GateLine> {
  const name = 'dominevo.requires.server covers what the addon uses (npm registry)'
  const manifest = readManifest(root)
  const declared = RequiresServerSchema.parse(manifest).dominevo?.requires?.server
  let releases: Awaited<ReturnType<RegistryReader['serverReleases']>>
  try {
    releases = await deps.registry.serverReleases()
  } catch (err) {
    return {
      name,
      status: 'FAIL',
      details: [`registry unreadable, so requires.server is unverified: ${String(err)}`],
    }
  }
  const verdict = judgeRequiresServer(
    declared,
    deriveRequires(floorsOf(manifest), releases, unreadableRanges(manifest)),
  )
  if (verdict.status === 'skip') return skip(name, verdict.lines.join('; '))
  return { name, status: verdict.status === 'pass' ? 'pass' : 'FAIL', details: verdict.lines }
}

async function hubCheck(
  root: string,
  hubUrl: string | undefined,
  deps: GateDeps,
): Promise<GateLine> {
  const name = 'target hub can install the addon (hub server >= requires.server)'
  if (hubUrl === undefined || deps.hubVersion === undefined) {
    return skip(name, 'no --hub given')
  }
  const declared = RequiresServerSchema.parse(readManifest(root)).dominevo?.requires?.server
  const min = declared === undefined ? null : minimumOf(declared)
  if (min === null) return skip(name, 'the addon declares no requires.server to compare with')
  let running: string | null
  try {
    running = await deps.hubVersion(hubUrl)
  } catch (err) {
    return {
      name,
      status: 'FAIL',
      details: [
        `hub server version unreadable: ${err instanceof Error ? err.message : String(err)}`,
      ],
    }
  }
  if (running === null) {
    return { name, status: 'FAIL', details: ['the hub reported no server version'] }
  }
  if (compareVersions(running, min) < 0) {
    return {
      name,
      status: 'FAIL',
      details: [`this hub cannot install the addon: hub ${running} < requires ${min}`],
    }
  }
  return { name, status: 'pass', details: [`hub ${running} >= requires ${min}`] }
}

function srcCheck(
  root: string,
  name: string,
  fn: (file: string, text: string) => readonly GateFinding[],
): GateLine {
  return result(name, lines(root, eachSource(root, fn)))
}

function uiCheck(root: string, deps: GateDeps): GateLine {
  const name = 'ui:check (colours, tokens, library components, accessible names)'
  if (!fs.existsSync(path.join(root, 'src'))) return skip(name, 'no src directory')
  const r = deps.runTool(['scripts/ui/cli.ts', 'check', 'src', '--root', root])
  if (r.status === 0) return { name, status: 'pass', details: [] }
  const found = r.output.split('\n').filter((l) => /^\S+:\d+\s/.test(l))
  return {
    name,
    status: 'FAIL',
    details: found.length > 0 ? found : [r.output.trim().split('\n').slice(-3).join(' | ')],
  }
}

function formatCheck(root: string, deps: GateDeps): GateLine {
  const name = 'format (biome, the repo config)'
  if (!fs.existsSync(path.join(root, 'src'))) return skip(name, 'no src directory')
  const r = deps.runTool(['biome', 'format', `--config-path=${REPO}`, path.join(root, 'src')])
  if (r.status === 0) return { name, status: 'pass', details: [] }
  const found = r.output
    .split('\n')
    .filter((l) => /^\S+\.(?:tsx?|json|css)\b/.test(l.trim()) && /format/i.test(l))
    .map((l) => l.trim())
  return {
    name,
    status: 'FAIL',
    details:
      found.length > 0
        ? found
        : [`run: ${REPO}/node_modules/.bin/biome format --write --config-path=${REPO} src`],
  }
}

function changelogCheck(root: string, deps: GateDeps): GateLine {
  const name = 'changelog [Unreleased] entry when src changed'
  const changed = deps.srcChanged(root)
  if (changed === null) return skip(name, 'not a git checkout: cannot tell whether src changed')
  if (!changed) return { name, status: 'pass', details: [] }
  const file = path.join(root, 'CHANGELOG.md')
  if (!fs.existsSync(file)) {
    return {
      name,
      status: 'FAIL',
      details: ['CHANGELOG.md is missing (npm run changelog:add -- --root <dir> "<line>")'],
    }
  }
  return hasUnreleasedEntry(fs.readFileSync(file, 'utf8'))
    ? { name, status: 'pass', details: [] }
    : {
        name,
        status: 'FAIL',
        details: [
          'CHANGELOG.md:1 src changed since the last release but [Unreleased] has no entry',
        ],
      }
}

function footprintCheck(root: string, deps: GateDeps): GateLine {
  const name = 'dist footprint'
  const entries = discoverExternalEntries(root)
  if (!entries.some((e) => fs.existsSync(e.entry))) {
    return skip(name, 'no dist (build the addon first)')
  }
  const r = deps.runTool(['scripts/check-addon-dist-footprint.ts', '--root', root])
  if (r.status === 0) return { name, status: 'pass', details: [] }
  const out = r.output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (r.status === 2) return skip(name, `guard unavailable: ${out[0] ?? 'exit 2'}`)
  return { name, status: 'FAIL', details: out.slice(0, 12) }
}

function linkCheck(root: string, deps: GateDeps): GateLine {
  const found = linksIntoRoot(deps.packagesDir, root).map(
    (p) => `${p} resolves into the addon (npm workspaces would pick it up) — remove the link`,
  )
  return result("no link from this checkout's packages/ into the addon", found)
}

/** Run every check, in order. */
export async function runGate(
  root: string,
  hubUrl: string | undefined,
  deps: GateDeps,
): Promise<readonly GateLine[]> {
  return [
    linkCheck(root, deps),
    manifestCheck(root),
    secretsCheck(root),
    srcCheck(root, 'casts (as any / as unknown as / as never)', castFindings),
    srcCheck(root, 'no console.* in src', consoleFindings),
    srcCheck(root, 'device log lines carry tags: { deviceId }', loggerTagFindings),
    srcCheck(
      root,
      'no value import of BaseAddon / capability from the @dominevo/types barrel',
      (f, t) => barrelImportFindings(f, t, deps.leanExports),
    ),
    uiCheck(root, deps),
    formatCheck(root, deps),
    i18nCheck(root),
    changelogCheck(root, deps),
    footprintCheck(root, deps),
    await requiresCheck(root, deps),
    await hubCheck(root, hubUrl, deps),
  ]
}

export function renderGate(gate: readonly GateLine[]): string {
  const out: string[] = []
  for (const g of gate) {
    out.push(`${g.status.padEnd(4)}  ${g.name}`)
    for (const d of g.details) out.push(`        ${d}`)
  }
  const failed = gate.filter((g) => g.status === 'FAIL').length
  out.push(
    failed === 0 ? 'addon:gate — all checks passed' : `addon:gate — ${failed} check(s) FAILED`,
  )
  return out.join('\n')
}

// --- the real world ---------------------------------------------------------

const ServerStatusSchema = z.object({ runningVersion: z.string().nullable() })

async function realHubVersion(hubUrl: string): Promise<string | null> {
  const conn = await connectHub({ workspaceRoot: REPO, server: hubUrl })
  const raw = await conn.client.call('GET', 'serverManagement.getServerPackageStatus')
  return ServerStatusSchema.parse(raw).runningVersion
}

function realRunTool(args: readonly string[]): ToolResult {
  const [first = '', ...rest] = args
  const bin = first.endsWith('.ts')
    ? path.join(REPO, 'node_modules/.bin/tsx')
    : path.join(REPO, 'node_modules/.bin', first)
  const argv = first.endsWith('.ts') ? [path.join(REPO, first), ...rest] : rest
  const r = spawnSync(bin, argv, { encoding: 'utf8', cwd: REPO, maxBuffer: 64 * 1024 * 1024 })
  return { status: r.status ?? 2, output: `${r.stdout}${r.stderr}` }
}

function git(root: string, args: readonly string[]): ToolResult {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  return { status: r.status ?? 2, output: r.stdout }
}

/** src changed since the last tag (or ever, with no tag), committed or not. */
export function realSrcChanged(root: string): boolean | null {
  if (git(root, ['rev-parse', '--git-dir']).status !== 0) return null
  const tag = git(root, ['describe', '--tags', '--abbrev=0'])
  const base = tag.status === 0 ? tag.output.trim() : null
  const diff = base === null ? null : git(root, ['diff', '--name-only', base, '--', 'src'])
  if (diff !== null && diff.output.trim() !== '') return true
  if (git(root, ['ls-files', '--others', '--exclude-standard', '--', 'src']).output.trim() !== '') {
    return true
  }
  return base === null
}

function realLeanExports(): ReadonlyMap<string, string> {
  return new Map(
    Object.entries(LEAN_ENTRIES).flatMap(([entry, source]) => {
      const file = path.join(REPO, source)
      if (!fs.existsSync(file)) return []
      const names = [...leanAddonExports(fs.readFileSync(file, 'utf8'))]
      return names.map((name): [string, string] => [name, entry])
    }),
  )
}

export function realDeps(): GateDeps {
  return {
    registry: npmRegistryReader(),
    hubVersion: realHubVersion,
    runTool: realRunTool,
    packagesDir: path.join(REPO, 'packages'),
    leanExports: realLeanExports(),
    srcChanged: realSrcChanged,
  }
}

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const i = argv.indexOf(flag)
  return i === -1 ? undefined : argv[i + 1]
}

async function main(): Promise<void> {
  let root: string | undefined
  let rest: readonly string[] = []
  try {
    const flag = parseRootFlag(process.argv.slice(2))
    root = flag.root
    rest = flag.rest
  } catch (err) {
    if (!(err instanceof RootFlagError)) throw err
    process.stderr.write(`${err.message}\n`)
    process.exit(2)
  }
  if (root === undefined) {
    process.stderr.write('usage: npm run addon:gate -- --root <addon dir> [--hub <url>] [--json]\n')
    process.exit(2)
  }
  const hub = flagValue(rest, '--hub')
  if (rest.includes('--hub') && (hub === undefined || hub.startsWith('--'))) {
    process.stderr.write('addon:gate — --hub needs a URL\n')
    process.exit(2)
  }
  const deps = realDeps()
  const gate = await runGate(root, hub, deps)
  process.stdout.write(
    `${rest.includes('--json') ? JSON.stringify(gate, null, 2) : renderGate(gate)}\n`,
  )
  if (gate.some((g) => g.status === 'FAIL')) process.exit(1)
}

if (process.argv[1] !== undefined && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err: unknown) => {
    process.stderr.write(`addon:gate — ${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(2)
  })
}
