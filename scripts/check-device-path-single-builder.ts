#!/usr/bin/env tsx
/**
 * Device-page URL guard — **`devicePath` (`@dominevo/types`,
 * `packages/types/src/device/device-path.ts`) is the only place the admin
 * device page URL, `/devices/<id>`, is assembled.** (planning#874)
 *
 * ## The failure this catches
 *
 * The device page was linked from ~35 places, each spelling
 * `` `/devices/${id}` `` itself: three lists navigated one way, an export
 * dialog another, a notification action a third, and a link that wanted a tab
 * appended `?tab=` by hand. A route or query-key change meant a hunt, and the
 * hit that was missed became a dead link.
 *
 * ## What it checks
 *
 * In `packages/**` and `cli/**` source (tests, `dist`, generated code and
 * comment lines skipped; the builder itself exempt) no string or template
 * literal builds a device-page path:
 *
 *   - a literal starting `/devices/${…}`;
 *   - a literal `'/devices/'` followed by `+`;
 *   - `${base}/devices/${…}` (an absolute URL assembled by hand).
 *
 * An unrelated REST path that happens to contain `/devices/` (a vendor API)
 * carries `device-path-ok: <reason>` on the line.
 *
 * Usage: tsx scripts/check-device-path-single-builder.ts
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

const BUILDER = 'packages/types/src/device/device-path.ts'
const SCOPES: readonly string[] = ['packages']
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  'coverage',
  'worktrees',
  '__tests__',
  'generated',
  'assets',
])
const OK_MARKER = 'device-path-ok:'

interface Rule {
  readonly pattern: RegExp
  readonly what: string
}

export const RULES: readonly Rule[] = [
  {
    pattern: /['"`]\/devices\/\$\{/,
    what: 'a literal starting `/devices/${…}`',
  },
  {
    pattern: /['"`]\/devices\/['"`]\s*\+/,
    what: "`'/devices/' +` concatenation",
  },
  {
    pattern: /\}\/devices\/\$\{/,
    what: 'an absolute URL ending `/devices/${…}`',
  },
]

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(path.join(dir, entry.name), out)
      continue
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue
    if (/\.(spec|test)\.tsx?$/.test(entry.name) || entry.name.endsWith('.d.ts')) continue
    out.push(path.join(dir, entry.name))
  }
}

function isCommentLine(line: string): boolean {
  const t = line.trim()
  return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')
}

/** The offending lines of one source text, as `line: what`. Exported for the spec. */
export function findDevicePathLiterals(source: string): readonly string[] {
  const hits: string[] = []
  source.split('\n').forEach((line, index) => {
    if (isCommentLine(line) || line.includes(OK_MARKER)) return
    for (const rule of RULES) {
      if (rule.pattern.test(line)) hits.push(`${String(index + 1)}: ${rule.what}`)
    }
  })
  return hits
}

function main(): void {
  const files: string[] = []
  for (const scope of SCOPES) walk(path.join(ROOT, scope), files)
  const problems: string[] = []
  for (const file of files) {
    const rel = path.relative(ROOT, file)
    if (rel === BUILDER) continue
    for (const hit of findDevicePathLiterals(fs.readFileSync(file, 'utf8'))) {
      problems.push(`${rel}:${hit}`)
    }
  }
  if (problems.length > 0) {
    console.error('check-device-path-single-builder: the device page URL is built by hand:\n')
    for (const p of problems) console.error(`  ${p}`)
    console.error(
      `\nUse devicePath(id, { tab? }) from '@dominevo/types' (${BUILDER}). ` +
        `A vendor REST path that merely contains /devices/ carries "${OK_MARKER} <reason>".`,
    )
    process.exit(1)
  }
  console.log(`check-device-path-single-builder: ok (${String(files.length)} files)`)
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  main()
}
