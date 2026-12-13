#!/usr/bin/env tsx
/**
 * No runtime code compares a device type to `DeviceType.Container` itself.
 *
 * About 90 files tested `type === DeviceType.Container`, each with its own
 * variant: some also counted the types that declare a primary child, some did
 * not, and nothing said which question the site was asking. The questions have
 * names now — `isGroupingDevice`, `isStructuralContainer`, `isPickable`,
 * `hasOwnStateType` (`packages/types/src/device/device-grouping.ts`) — and a
 * site asks the one it means. A raw comparison asks none of them and moves
 * with the next type that groups children.
 *
 * Flagged: `=== / !== / == / !=` against `DeviceType.Container`, and against
 * the string `'container'` when the other operand names a type (`.type`,
 * `deviceType`, `parentType` …). A refusal reason or a discovery kind that
 * happens to read `'container'` is not a device type and passes.
 *
 * Not flagged: membership forms (`new Set([DeviceType.Container])`,
 * `.includes(...)`, a `switch` case) and record keys. A type list such as
 * `BUILD_EXCLUDED_TYPES` passes this guard and is reviewed by hand.
 *
 * Allowed: the definitions (`packages/types/src/device/`), the one file the
 * viewer mirrors, and — as a TEMPORARY blanket — every `packages/addon-provider-*`
 * tree. Providers create containers, but many of their compares are reads; they
 * move to the predicates with the provider rewrite (planning#1204 phase B), and
 * this prefix narrows then (see `ALLOWED_PREFIXES`).
 * Scope: runtime source — `packages/<pkg>/src` and `server/backend/src`,
 * without specs, `__tests__` or generated code. Comment-only lines are skipped.
 * The `viewer/` submodule is not scanned; it adopts the predicates later.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const ENUM_CMP = /(?:[!=]==?\s*DeviceType\.Container\b|\bDeviceType\.Container\s*[!=]==?(?!>))/
const STRING_CMP_RIGHT = /([A-Za-z_$][\w$.?]*)\s*[!=]==?\s*'container'/
const STRING_CMP_LEFT = /'container'\s*[!=]==?\s*([A-Za-z_$][\w$.?]*)/
const TYPE_OPERAND = /type/i

/** Path prefixes that may compare: the definitions and the container-creating providers. */
export const ALLOWED_PREFIXES: readonly string[] = [
  'packages/types/src/device/',
  'packages/addon-provider-',
  // Mirrored byte-for-byte by the viewer (`check-device-name-in-sync.ts`) and
  // reads `@dominevo/types/client`, which the viewer resolves from an installed
  // release. It adopts `isGroupingDevice` when the viewer does, in both copies.
  'packages/ui-library/src/composites/device-name/format-device-name.ts',
]

const SKIP_DIRS = new Set([
  'dist',
  'node_modules',
  '.git',
  'coverage',
  'generated',
  '__tests__',
  '__mocks__',
])
const SOURCE_RE = /\.(?:ts|tsx|mts|cts)$/
const NON_RUNTIME_RE = /\.(?:spec|test|d)\.(?:ts|tsx|mts|cts)$/

function walk(dir: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (SOURCE_RE.test(name) && !NON_RUNTIME_RE.test(name)) out.push(full)
  }
}

function runtimeRoots(): string[] {
  const roots = [path.join(ROOT, 'server/backend/src')]
  for (const pkg of readdirSync(path.join(ROOT, 'packages'))) {
    roots.push(path.join(ROOT, 'packages', pkg, 'src'))
  }
  return roots
}

function isCommentLine(text: string): boolean {
  const t = text.trimStart()
  return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')
}

function comparesToContainer(text: string): boolean {
  if (ENUM_CMP.test(text)) return true
  const right = STRING_CMP_RIGHT.exec(text)
  if (right !== null && TYPE_OPERAND.test(right[1] ?? '')) return true
  const left = STRING_CMP_LEFT.exec(text)
  return left !== null && TYPE_OPERAND.test(left[1] ?? '')
}

export interface RawContainerFinding {
  readonly file: string
  readonly line: number
  readonly text: string
}

export function findRawContainerComparisons(
  files: readonly { readonly rel: string; readonly content: string }[],
): RawContainerFinding[] {
  const findings: RawContainerFinding[] = []
  for (const { rel, content } of files) {
    if (ALLOWED_PREFIXES.some((prefix) => rel.startsWith(prefix))) continue
    for (const [i, text] of content.split('\n').entries()) {
      if (isCommentLine(text)) continue
      if (comparesToContainer(text)) findings.push({ file: rel, line: i + 1, text: text.trim() })
    }
  }
  return findings
}

function main(): void {
  const paths: string[] = []
  for (const root of runtimeRoots()) walk(root, paths)
  const files = paths.map((p) => ({
    rel: path.relative(ROOT, p).split(path.sep).join('/'),
    content: readFileSync(p, 'utf-8'),
  }))
  const findings = findRawContainerComparisons(files)
  if (findings.length === 0) {
    console.log(`check-no-raw-container-type: ${files.length} runtime files, no raw comparison`)
    return
  }
  console.error(
    'check-no-raw-container-type: ask the question you mean — isGroupingDevice, isStructuralContainer, ' +
      'isPickable or hasOwnStateType (@dominevo/types, device-grouping.ts), not a raw compare to Container:',
  )
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.text}`)
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
