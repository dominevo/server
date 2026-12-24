/**
 * The guard that keeps every npm child of a node on the node's own cache and
 * inside the count the cache cleanup waits on (planning#1538). Each shape is
 * proved red on the form it took in the tree before the rule. The real tree
 * is not walked here: the repository-guards step runs the guard over it.
 */
import { describe, expect, it } from 'vitest'
import {
  DEVELOPER_TOOL_PREFIXES,
  findNpmSpawnSites,
  NPM_SPAWN_FILES,
} from '../check-npm-spawn-sites.js'
import { stripComments } from '../lib/walk-sources.js'

const ELSEWHERE = 'server/backend/src/core/addon/addon-package.service.ts'

const found = (src: string, rel = ELSEWHERE) =>
  findNpmSpawnSites([{ rel, code: stripComments(src) }]).map((f) => `${f.file}:${f.line}`)

describe('npm started outside the two allowed files', () => {
  it('refuses a bare npm child: the duplicate helper this rule replaced', () => {
    const src = [
      'async function execNodeNpm(args: readonly string[]) {',
      "  return execFileAsync('npm', [...args], { env: process.env })",
      '}',
    ].join('\n')
    expect(found(src)).toEqual([`${ELSEWHERE}:2`])
  })

  it('refuses npx, the Windows shim, a shell line and a call wrapped over lines', () => {
    expect(found("execFile('npx', ['--yes', 'electron-rebuild'])\n")).toHaveLength(1)
    expect(found("spawn('npm.cmd', args, { shell: true })\n")).toHaveLength(1)
    expect(found('execSync(`npm pack --json`, { cwd })\n')).toHaveLength(1)
    expect(found("await execFileAsync(\n  'npm',\n  ['view', name],\n)\n")).toEqual([
      `${ELSEWHERE}:2`,
    ])
  })

  it('refuses the watched-command shape', () => {
    const src = "return runWatchedCommand({\n  command: 'npm',\n  args,\n})\n"
    expect(found(src, 'packages/node-root/src/root-update-service.ts')).toEqual([
      'packages/node-root/src/root-update-service.ts:2',
    ])
  })

  it('reports one line once, even when both shapes name npm on it', () => {
    expect(found("spawn('npm', [], { command: 'npm' })\n")).toHaveLength(1)
  })
})

describe('what is not a start of npm', () => {
  it('leaves the helper calls, install sources and other tools alone', () => {
    const src = [
      "await execSystemNpm('npm', ['pack', spec], { timeout, logger })",
      "await execSystemNpm('npx', ['--yes', 'tool'], { timeout, logger })",
      "type InstalledSource = 'npm' | 'local'",
      "const result = { source: 'npm', command: 'npm-check' }",
      "execFile('npmrc-reader', [])",
      "execFile('tar', ['-xzf', tgz])",
      "logger.info('npm install complete')",
    ].join('\n')
    expect(found(src)).toEqual([])
  })

  it('leaves a comment that quotes the forbidden call alone', () => {
    expect(found("// never execFile('npm', …) here\n/* spawn('npx') */\n")).toEqual([])
  })
})

describe('who may start npm', () => {
  const bare = "spawn('npm', ['install'])\n"

  it('allows the two files that own the cache, the count and the watch', () => {
    expect(NPM_SPAWN_FILES).toEqual([
      'packages/system/src/kernel/deps/npm-command.ts',
      'packages/node-root/src/npm-install-watch.ts',
    ])
    for (const rel of NPM_SPAWN_FILES) expect(found(bare, rel)).toEqual([])
  })

  it('exempts developer-machine tools by name, and nothing beside them', () => {
    expect(DEVELOPER_TOOL_PREFIXES).toEqual([
      'packages/cli/',
      'packages/nx-plugin/',
      'packages/desktop/scripts/',
    ])
    expect(found(bare, 'packages/cli/src/commands/update.ts')).toEqual([])
    expect(found(bare, 'packages/nx-plugin/src/lib/pack-addon.ts')).toEqual([])
    expect(found(bare, 'packages/desktop/scripts/package.mjs')).toEqual([])
    // The desktop app itself runs on a node; a package that only shares a prefix is judged.
    expect(found(bare, 'packages/desktop/src/main.ts')).toHaveLength(1)
    expect(found(bare, 'packages/cli-helpers/src/x.ts')).toHaveLength(1)
    // A neighbour of an allowed file is not allowed.
    expect(found(bare, 'packages/system/src/kernel/deps/manifest-native-deps.ts')).toHaveLength(1)
  })
})
