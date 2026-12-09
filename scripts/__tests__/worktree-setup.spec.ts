import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/**
 * scripts/worktree-setup.sh against a throwaway origin + main clone: the one
 * way an agent worktree is made, and an audit that lists but never deletes.
 */
const script = join(import.meta.dirname, '../worktree-setup.sh')

let base = ''
let main = ''

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function setup(cwd: string, ...args: string[]): { code: number | null; out: string } {
  const r = spawnSync('bash', [script, ...args], { cwd, encoding: 'utf8' })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'wt-setup-')))
  const origin = join(base, 'origin.git')
  git(base, 'init', '--bare', '--initial-branch=main', origin)
  main = join(base, 'main')
  git(base, 'clone', '--quiet', origin, main)
  git(main, 'config', 'user.email', 'dev@example.com')
  git(main, 'config', 'user.name', 'Dev')
  writeFileSync(join(main, 'README'), 'x')
  git(main, 'add', 'README')
  git(main, 'commit', '--quiet', '-m', 'init')
  git(main, 'push', '--quiet', 'origin', 'main')
  mkdirSync(join(main, 'node_modules/dep'), { recursive: true })
})

afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('worktree-setup', () => {
  it('adds a worktree from origin/main with the clone identity and a linked node_modules', () => {
    const r = setup(main, 'feat-x', 'feat-x')
    expect(r.code).toBe(0)
    const wt = join(main, '.claude/worktrees/feat-x')
    expect(git(wt, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat-x')
    expect(git(wt, 'config', 'user.email')).toBe('dev@example.com')
    // the root node_modules is a real dir of links into main's entries
    expect(lstatSync(join(wt, 'node_modules')).isSymbolicLink()).toBe(false)
    expect(readlinkSync(join(wt, 'node_modules/dep'))).toBe(join(main, 'node_modules/dep'))
  })

  it('links every workspace node_modules of the main clone, not only the root one', () => {
    mkdirSync(join(main, 'packages/system/node_modules/nunjucks'), {
      recursive: true,
    })
    writeFileSync(join(main, 'packages/system/package.json'), '{}')
    mkdirSync(join(main, 'server/backend/node_modules'), { recursive: true })
    writeFileSync(join(main, 'server/backend/package.json'), '{}')
    git(main, 'add', 'packages/system/package.json', 'server/backend/package.json')
    git(main, 'commit', '--quiet', '-m', 'workspaces')
    git(main, 'push', '--quiet', 'origin', 'main')
    expect(setup(main, 'ws', 'ws').code).toBe(0)
    const wt = join(main, '.claude/worktrees/ws')
    expect(readlinkSync(join(wt, 'packages/system/node_modules'))).toBe(
      join(main, 'packages/system/node_modules'),
    )
    expect(readlinkSync(join(wt, 'server/backend/node_modules'))).toBe(
      join(main, 'server/backend/node_modules'),
    )
    expect(existsSync(join(wt, 'packages/system/node_modules/nunjucks'))).toBe(true)
  })

  it('--link heals a harness-made worktree: missing links added, idempotent, a real dir untouched', () => {
    for (const pkg of ['a', 'b']) {
      mkdirSync(join(main, `packages/${pkg}/node_modules/dep`), {
        recursive: true,
      })
      writeFileSync(join(main, `packages/${pkg}/package.json`), '{}')
      git(main, 'add', `packages/${pkg}/package.json`)
    }
    git(main, 'commit', '--quiet', '-m', 'ws')
    git(main, 'push', '--quiet', 'origin', 'main')
    // a worktree the harness made: no setup script, no links at all
    const wt = join(base, 'harness-wt')
    git(main, 'worktree', 'add', '--quiet', '-b', 'harness', wt, 'origin/main')
    // packages/b holds a REAL installed dir that must never be replaced
    mkdirSync(join(wt, 'packages/b/node_modules'), { recursive: true })
    writeFileSync(join(wt, 'packages/b/node_modules/own'), 'mine')

    const first = setup(wt, '--link')
    expect(first.code).toBe(0)
    expect(first.out).toMatch(/2 node_modules link\(s\) changed/)
    expect(readlinkSync(join(wt, 'node_modules/dep'))).toBe(join(main, 'node_modules/dep'))
    expect(readlinkSync(join(wt, 'packages/a/node_modules'))).toBe(
      join(main, 'packages/a/node_modules'),
    )
    expect(lstatSync(join(wt, 'packages/b/node_modules')).isSymbolicLink()).toBe(false)
    expect(existsSync(join(wt, 'packages/b/node_modules/own'))).toBe(true)

    const again = setup(wt, '--link')
    expect(again.out).toMatch(/0 node_modules link\(s\) changed/)
    expect(setup(wt, '--link', '--quiet').out).toBe('')
    // the main clone is a no-op
    expect(setup(main, '--link').out).toContain('main clone, nothing to link')
  })

  it('refuses an existing branch and an npm install', () => {
    expect(setup(main, 'a', 'main').code).toBe(1)
    expect(setup(main, '--install').code).toBe(2)
  })

  it('--prune lists a stray directory and an installed node_modules, deleting neither', () => {
    expect(setup(main, 'ok', 'ok').code).toBe(0)
    expect(setup(main, 'heavy', 'heavy').code).toBe(0)
    const heavy = join(main, '.claude/worktrees/heavy/node_modules')
    // a real installed package inside it: no longer just a dir of links
    mkdirSync(join(heavy, 'real-pkg'))
    const stray = join(main, '.claude/worktrees/leftover')
    mkdirSync(stray)
    const r = setup(main, '--prune')
    expect(r.code).toBe(0)
    expect(r.out).toContain(`stray (not a registered worktree, not deleted): ${stray}`)
    expect(r.out).toContain(`installed node_modules (not a link to main, not deleted): ${heavy}`)
    expect(r.out).not.toContain('worktrees/ok')
    expect(existsSync(stray)).toBe(true)
    expect(existsSync(heavy)).toBe(true)
  })
})
