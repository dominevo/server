#!/usr/bin/env tsx
/**
 * No tracked file carries the previous product name, in any case (planning#910).
 *
 * The product is Dominevo. The old name survives only as a leftover: an env
 * prefix, a fallback read, an alias, a migration shim, a doc that still calls
 * the product by it. Each one keeps a retired path half alive, so none is kept.
 *
 * TEMPORARY EXCLUSIONS — phase B removes them (planning#910), one by one, until
 * `EXCLUDED` is empty:
 *  - `docs/decisions/` and `docs/design/` (records, renamed in phase B)
 *  - every `CHANGELOG.md` (history lines, phase B)
 *  - `viewer/` (its own repository, phase C) and the web/native bundles built
 *    from it under `packages/addon-pipeline-orchestrator/assets/`
 *  - `docs/reference/coverage.md` (generated; it lists decision file names that
 *    still carry the old name until phase B renames them)
 * A binary file is judged by its path only.
 *
 * The pattern is built from parts: this file never carries the name itself.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The previous name, from parts. */
const LEGACY_NAME = new RegExp(['cam', 'stack'].join(''), 'i')

/** Paths phase B / C will bring into scope; see the header. */
const EXCLUDED: readonly RegExp[] = [
  /^docs\/decisions\//,
  /^docs\/design\//,
  /(?:^|\/)CHANGELOG\.md$/,
  /^viewer\//,
  /^packages\/addon-pipeline-orchestrator\/assets\//,
  /^docs\/reference\/coverage\.md$/,
]

export interface NameFinding {
  readonly file: string
  readonly line: number
  readonly text: string
}

export function inScope(file: string): boolean {
  return !EXCLUDED.some((re) => re.test(file))
}

/** Every line of `source` that carries the name, plus the path itself when it does. */
export function findLegacyName(file: string, source: string): readonly NameFinding[] {
  const found: NameFinding[] = []
  if (LEGACY_NAME.test(file)) found.push({ file, line: 0, text: '(the path itself)' })
  source.split('\n').forEach((text, i) => {
    if (LEGACY_NAME.test(text)) found.push({ file, line: i + 1, text: text.trim().slice(0, 160) })
  })
  return found
}

function trackedFiles(root: string): readonly string[] {
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return out.split('\0').filter((f) => f !== '')
}

function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0)
}

/** Walk the tracked, in-scope files of the repository at `root`. */
export function scanRepo(root: string): {
  readonly files: number
  readonly findings: readonly NameFinding[]
} {
  const files = trackedFiles(root).filter(inScope)
  const findings: NameFinding[] = []
  for (const rel of files) {
    let buf: Buffer
    try {
      buf = readFileSync(path.join(root, rel))
    } catch {
      continue // tracked but deleted in the working tree, or a submodule
    }
    findings.push(...findLegacyName(rel, isBinary(buf) ? '' : buf.toString('utf8')))
  }
  return { files: files.length, findings }
}

function main(): number {
  const { files, findings } = scanRepo(ROOT)
  if (findings.length === 0) {
    console.log(`check-no-legacy-name: ${files} files, no previous product name`)
    return 0
  }
  for (const f of findings) console.error(`${f.file}:${f.line}: ${f.text}`)
  console.error(
    'check-no-legacy-name: the product is Dominevo (planning#910). Remove the previous name — ' +
      'no fallback, alias or shim keyed on it is kept.',
  )
  return 1
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(main())
}
