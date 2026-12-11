import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script, no declaration file
import { publishPreflight } from '../publish-preflight.mjs'

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const g = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env }).trim()

describe('publish:preflight', () => {
  let base: string
  let clone: string
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'pub-pre-')))
    const origin = join(base, 'origin.git')
    g(base, 'init', '--bare', '--initial-branch=main', origin)
    clone = join(base, 'clone')
    g(base, 'clone', '--quiet', origin, clone)
    g(clone, 'config', 'user.email', 't@example.com')
    g(clone, 'config', 'user.name', 't')
    writeFileSync(join(clone, 'f.txt'), 'pushed\n')
    g(clone, 'add', 'f.txt')
    g(clone, 'commit', '--quiet', '-m', 'pushed')
    g(clone, 'push', '--quiet', 'origin', 'main')
    writeFileSync(join(clone, 'f.txt'), 'local only\n')
    g(clone, 'commit', '--quiet', '-am', 'local')
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  const gateScript = (out: string, code: number): string[] => [
    'node',
    '-e',
    `require('fs').writeFileSync(${JSON.stringify(out)}, require('fs').readFileSync('f.txt','utf8') + process.cwd() + '\\n' + process.argv.slice(1).join(' ')); process.exit(${code})`,
    '--',
  ]

  it('runs the gate in a detached checkout of origin/main, not of this tree, and cleans up', () => {
    const out = join(base, 'seen.txt')
    const logs: string[] = []
    const code = publishPreflight({
      cwd: clone,
      forward: ['--only', 'packages/x'],
      gate: gateScript(out, 0),
      log: (l: string) => logs.push(l),
    })
    expect(code).toBe(0)
    const seen = readFileSync(out, 'utf8')
    expect(seen.startsWith('pushed\n')).toBe(true) // the pushed file, not the local commit's
    expect(seen).toContain('--only packages/x')
    expect(logs.join('\n')).toMatch(/NOTE these local commits are not on origin\/main/)
    expect(existsSync(seen.split('\n')[1] as string)).toBe(false)
    expect(g(clone, 'worktree', 'list').split('\n')).toHaveLength(1)
  })

  it('returns the gate verdict', () => {
    const code = publishPreflight({
      cwd: clone,
      gate: gateScript(join(base, 'x'), 1),
      log: () => {},
    })
    expect(code).toBe(1)
  })
})
