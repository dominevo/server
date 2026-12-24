#!/usr/bin/env tsx
/**
 * Code that runs on a node starts npm in two places only.
 *
 * A node keeps its own npm cache under its data directory and bounds it
 * (planning#1538): the download store is emptied after an install, and only
 * while no npm child of the node is running. Both halves depend on every npm
 * child being started by the code that points it at that cache and counts it.
 * A `spawn('npm')` anywhere else downloads into the cache of the runtime
 * user's home, which nothing bounds, and is an install the cleanup cannot see:
 * it can lose its store mid-download.
 *
 * The two places:
 *
 *  - `packages/system/src/kernel/deps/npm-command.ts` (`runNpm`,
 *    `execSystemNpm`): the cache and the count.
 *  - `packages/node-root/src/npm-install-watch.ts`: the watcher that runs a
 *    long install and kills one that stalls. It is handed its argv and its
 *    environment by a caller that goes through the first.
 *
 * Exempt by name are the tools that run on a developer machine, never on a
 * node: the CLI, the build plugin, and the desktop packaging scripts.
 *
 * What is matched, on code with comments blanked:
 *
 *  - a child-process call whose first argument is a string starting with
 *    `npm` or `npx` (`spawn('npm', …)`, `execSync('npm run …')`);
 *  - a `command: 'npm'` property, the shape a watched command takes.
 *
 * Textual: a command name assembled at runtime, or passed in a variable,
 * passes. Scope: tracked source under `packages/` and `server/`; specs are
 * not scanned.
 */
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { walkSources } from './lib/walk-sources.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SCAN_ROOTS: readonly string[] = ['packages', 'server']

/** The only files that may start npm on a node. */
export const NPM_SPAWN_FILES: readonly string[] = [
  'packages/system/src/kernel/deps/npm-command.ts',
  'packages/node-root/src/npm-install-watch.ts',
]

/** Developer-machine tools: they never run on a node. */
export const DEVELOPER_TOOL_PREFIXES: readonly string[] = [
  'packages/cli/',
  'packages/nx-plugin/',
  'packages/desktop/scripts/',
]

const NPM_WORD = String.raw`(?:npm|npx)(?:\.cmd)?(?![\w-])`
const SPAWN_CALL = new RegExp(
  String.raw`\b(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|execFileAsync|execAsync|execa)\s*\(\s*['"\`]${NPM_WORD}`,
  'g',
)
const COMMAND_PROPERTY = new RegExp(String.raw`\bcommand\s*:\s*['"\`]${NPM_WORD}['"\`]`, 'g')

export interface NpmSpawnFinding {
  readonly file: string
  readonly line: number
  readonly text: string
}

export interface NpmSpawnSource {
  readonly rel: string
  /** Contents with comments blanked (`stripComments`). */
  readonly code: string
}

function isJudged(rel: string): boolean {
  if (NPM_SPAWN_FILES.includes(rel)) return false
  return !DEVELOPER_TOOL_PREFIXES.some((prefix) => rel.startsWith(prefix))
}

export function findNpmSpawnSites(files: readonly NpmSpawnSource[]): NpmSpawnFinding[] {
  const findings: NpmSpawnFinding[] = []
  for (const { rel, code } of files) {
    if (!isJudged(rel)) continue
    const lines = code.split('\n')
    const seen = new Set<number>()
    for (const pattern of [SPAWN_CALL, COMMAND_PROPERTY]) {
      for (const match of code.matchAll(pattern)) {
        // The call may be wrapped: report the line that names npm.
        const line = code.slice(0, match.index + match[0].length).split('\n').length
        if (seen.has(line)) continue
        seen.add(line)
        findings.push({ file: rel, line, text: (lines[line - 1] ?? '').trim() })
      }
    }
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

function main(): void {
  const files = walkSources(ROOT, SCAN_ROOTS)
  const findings = findNpmSpawnSites(files)
  if (findings.length === 0) {
    console.log(`check-npm-spawn-sites: ${files.length} files, npm is started only where allowed`)
    return
  }
  console.error(
    'check-npm-spawn-sites: code that runs on a node starts npm only through runNpm / ' +
      'execSystemNpm (packages/system/src/kernel/deps/npm-command.ts), so the child uses the ' +
      "node's own cache and is counted while it runs:",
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
