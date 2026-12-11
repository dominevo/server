#!/usr/bin/env tsx
/**
 * `@dominevo/viewer-kit` declares what the viewer host exports (planning#909).
 *
 * ## The failure this catches
 *
 * Every addon that ships a React Native app used to carry its own ambient
 * `declare module '@dominevo/viewer-kit'`, hand-copied from the viewer's host
 * code. The copies drifted from the host and from each other (a missing
 * `scrim` colour, a `PluginRootProps` and a `bordered` prop the host never had,
 * untyped sheet props). The types now live once, in `packages/viewer-kit`; this
 * guard keeps that one copy true to the host.
 *
 * ## What it checks
 *
 *  - every VALUE export of `viewer/src/plugins/viewer-kit.ts` (a function, a
 *    const, or a name in an `export { … } from`, type-only names excluded) is
 *    declared by `packages/viewer-kit/index.d.ts`, and the other way round;
 *  - `HOST_API` in the viewer's `host-registry.ts` equals the package's
 *    `export type HOST_API = N`, and the package never declares `HOST_API` as a
 *    value (the host exports no such value; a plugin importing it would get
 *    `undefined`).
 *
 * It is a static parse of both files, never a type import of the viewer (that
 * would drag the React Native dependency tree into the guard).
 *
 * ## What it does NOT check
 *
 * Only export NAMES and the `HOST_API` number. A changed signature, prop or
 * type of an existing export passes. That is checked at compile time by the
 * follow-up: the viewer types its kit object with `satisfies` against the
 * published package, so a signature drift fails in the viewer repository.
 *
 * ## Without the submodule
 *
 * A missing host is a hard FAIL when `CI` is set or `--require-host` is passed
 * (checks.yml checks the `viewer` submodule out for it). A local run without
 * the flag SKIPS the host comparison and says so; the package's own shape
 * (a `HOST_API` type, no `HOST_API` value, no duplicate export) still runs.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/** `--viewer <dir>` or `DOMINEVO_VIEWER_DIR` points at another viewer checkout (a worktree has no submodule content). */
const viewerFlag = process.argv.indexOf('--viewer')
const VIEWER_OVERRIDE =
  viewerFlag >= 0 ? process.argv[viewerFlag + 1] : process.env.DOMINEVO_VIEWER_DIR
const VIEWER =
  VIEWER_OVERRIDE !== undefined && VIEWER_OVERRIDE !== ''
    ? path.resolve(VIEWER_OVERRIDE)
    : path.join(ROOT, 'viewer')
const HOST_KIT = path.join(VIEWER, 'src/plugins/viewer-kit.ts')
const HOST_REGISTRY = path.join(VIEWER, 'src/plugins/host-registry.ts')
const PACKAGE_DTS = path.join(ROOT, 'packages/viewer-kit/index.d.ts')

export interface ParityFinding {
  readonly kind:
    | 'missing-in-package'
    | 'extra-in-package'
    | 'host-api'
    | 'duplicate'
    | 'host-api-value'
    | 'unparsed'
  readonly detail: string
}

/** Every `/* … *\/` block and every whole-line `//` comment removed; code is left as written. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n')
}

function exportListNames(list: string): string[] {
  const names: string[] = []
  for (const raw of list.split(',')) {
    const item = raw.trim()
    if (item === '' || /^type\s/.test(item)) continue
    const alias = /\bas\s+([A-Za-z_$][\w$]*)$/.exec(item)
    const plain = /^([A-Za-z_$][\w$]*)$/.exec(item)
    const name = alias?.[1] ?? plain?.[1]
    if (name !== undefined) names.push(name)
  }
  return names
}

/** The runtime names the host kit exports (what `host-modules.ts` hands to a plugin's `require`). */
export function hostValueExports(kitSource: string): {
  readonly names: string[]
  readonly unparsed: string[]
} {
  const code = stripComments(kitSource)
  const names: string[] = []
  const unparsed: string[] = []
  for (const m of code.matchAll(/^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm))
    names.push(m[1] ?? '')
  for (const m of code.matchAll(/^export\s+const\s+([A-Za-z_$][\w$]*)/gm)) names.push(m[1] ?? '')
  for (const m of code.matchAll(/^export\s*\{([^}]*)\}/gm))
    names.push(...exportListNames(m[1] ?? ''))
  for (const m of code.matchAll(/^export\s+\*.*$/gm)) unparsed.push(m[0].trim())
  for (const m of code.matchAll(/^export\s+(?:let|var|class|default|enum)\b.*$/gm))
    unparsed.push(m[0].trim())
  return { names: names.filter((n) => n !== ''), unparsed }
}

/** The value names `index.d.ts` declares: `export declare function|const|class X`. */
export function packageValueExports(dts: string): string[] {
  const code = stripComments(dts)
  const names: string[] = []
  for (const m of code.matchAll(
    /^export\s+(?:declare\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]*)/gm,
  ))
    names.push(m[1] ?? '')
  return names.filter((n) => n !== '')
}

/** `export const HOST_API = N` of the viewer's registry. */
export function hostApiOfRegistry(registrySource: string): number | null {
  const m = /^export\s+const\s+HOST_API\s*=\s*(\d+)/m.exec(stripComments(registrySource))
  return m?.[1] === undefined ? null : Number(m[1])
}

/** `export type HOST_API = N` of the package. */
export function hostApiOfPackage(dts: string): number | null {
  const m = /^export\s+type\s+HOST_API\s*=\s*(\d+)/m.exec(stripComments(dts))
  return m?.[1] === undefined ? null : Number(m[1])
}

function duplicates(names: readonly string[]): string[] {
  return [...new Set(names.filter((n, i) => names.indexOf(n) !== i))]
}

/** The package's own shape: valid without the host. */
export function packageFindings(dts: string): ParityFinding[] {
  const findings: ParityFinding[] = []
  const names = packageValueExports(dts)
  for (const name of duplicates(names))
    findings.push({
      kind: 'duplicate',
      detail: `${name} is declared twice in packages/viewer-kit/index.d.ts`,
    })
  if (names.includes('HOST_API'))
    findings.push({
      kind: 'host-api-value',
      detail:
        'HOST_API must be a type (`export type HOST_API = N`): the host exports no such value',
    })
  if (hostApiOfPackage(dts) === null)
    findings.push({
      kind: 'host-api',
      detail: 'packages/viewer-kit/index.d.ts has no `export type HOST_API = <number>`',
    })
  return findings
}

/** The package against the host kit and registry. */
export function parityFindings(input: {
  readonly kitSource: string
  readonly registrySource: string
  readonly dts: string
}): ParityFinding[] {
  const findings = packageFindings(input.dts)
  const host = hostValueExports(input.kitSource)
  for (const line of host.unparsed)
    findings.push({
      kind: 'unparsed',
      detail: `the host kit has an export form this guard cannot read: ${line}`,
    })
  for (const name of duplicates(host.names))
    findings.push({ kind: 'duplicate', detail: `${name} is exported twice by the host kit` })
  const declared = new Set(packageValueExports(input.dts))
  const exported = new Set(host.names)
  for (const name of [...exported].sort()) {
    if (!declared.has(name))
      findings.push({
        kind: 'missing-in-package',
        detail: `${name}: exported by the host, not declared by packages/viewer-kit`,
      })
  }
  for (const name of [...declared].sort()) {
    if (name !== 'HOST_API' && !exported.has(name))
      findings.push({
        kind: 'extra-in-package',
        detail: `${name}: declared by packages/viewer-kit, not exported by the host`,
      })
  }
  const hostApi = hostApiOfRegistry(input.registrySource)
  const packageApi = hostApiOfPackage(input.dts)
  if (hostApi === null)
    findings.push({
      kind: 'host-api',
      detail: 'host-registry.ts has no `export const HOST_API = <number>`',
    })
  else if (packageApi !== null && packageApi !== hostApi)
    findings.push({
      kind: 'host-api',
      detail: `HOST_API is ${hostApi} in the host and ${packageApi} in packages/viewer-kit`,
    })
  return findings
}

/** A missing host fails when the run must have one (CI, or `--require-host`). */
export function hostRequired(
  env: Readonly<Record<string, string | undefined>>,
  argv: readonly string[],
): boolean {
  return (
    argv.includes('--require-host') || (env.CI !== undefined && env.CI !== '' && env.CI !== 'false')
  )
}

function main(): void {
  const dts = readFileSync(PACKAGE_DTS, 'utf8')
  const hostPresent = existsSync(HOST_KIT) && existsSync(HOST_REGISTRY)
  const findings = hostPresent
    ? parityFindings({
        kitSource: readFileSync(HOST_KIT, 'utf8'),
        registrySource: readFileSync(HOST_REGISTRY, 'utf8'),
        dts,
      })
    : packageFindings(dts)
  if (findings.length > 0) {
    console.error('check-viewer-kit-parity: packages/viewer-kit and the viewer host disagree:')
    for (const f of findings) console.error(`  [${f.kind}] ${f.detail}`)
    process.exit(1)
  }
  if (!hostPresent && hostRequired(process.env, process.argv)) {
    console.error(
      'check-viewer-kit-parity: the viewer host is required here (CI or --require-host) but viewer/src/plugins is missing: check the submodule out',
    )
    process.exit(1)
  }
  if (!hostPresent) {
    console.log(
      'check-viewer-kit-parity: viewer submodule not checked out: only the package shape was checked, the host comparison was SKIPPED',
    )
    return
  }
  console.log(
    `check-viewer-kit-parity: ${packageValueExports(dts).length} value exports and HOST_API ${hostApiOfPackage(dts)} agree with the host`,
  )
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
