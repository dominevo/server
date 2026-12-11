import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/**
 * scripts/worktree-setup.sh against a throwaway origin + main clone: the one
 * way an agent worktree is made, and an audit that lists but never deletes.
 */
const script = join(import.meta.dirname, '../worktree-setup.sh')

/**
 * Every step here is a real process (bash, git), and what a process costs to
 * start is the host's to decide: on a contended machine one `git` took 0.05 to
 * 2.3 s, and the seven the fixture needs took 10.7 and 13.9 s against the
 * default 10 s hook budget. So the origin + clone pair is built ONCE and each
 * test gets a plain directory copy of it (about 15 ms, no process at all).
 *
 * What remains per test is the script itself, and it is still processes: with
 * the fixture gone, 20 runs under 36 CPU hogs on an already loaded host had a
 * slowest single test of 14.5 s (three runs over the default 10 s). The budget
 * is about four times that, because a spawn that is merely slow is not what
 * this spec judges.
 */
const SPAWN_BUDGET_MS = 60_000

/** No developer or machine git config (hooks path, signing, templates) reaches the fixture. */
const gitEnv: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
}

let template = ''
let base = ''
let main = ''

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: gitEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function setup(cwd: string, ...args: string[]): { code: number | null; out: string } {
  const r = spawnSync('bash', [script, ...args], {
    cwd,
    encoding: 'utf8',
    env: gitEnv,
  })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}

beforeAll(() => {
  template = realpathSync(mkdtempSync(join(tmpdir(), 'wt-setup-tpl-')))
  const origin = join(template, 'origin.git')
  git(template, 'init', '--bare', '--initial-branch=main', origin)
  const clone = join(template, 'main')
  git(template, 'clone', '--quiet', origin, clone)
  git(clone, 'config', 'user.email', 'dev@example.com')
  git(clone, 'config', 'user.name', 'Dev')
  writeFileSync(join(clone, 'README'), 'x')
  git(clone, 'add', 'README')
  git(clone, 'commit', '--quiet', '-m', 'init')
  git(clone, 'push', '--quiet', 'origin', 'main')
  mkdirSync(join(clone, 'node_modules/dep'), { recursive: true })
}, SPAWN_BUDGET_MS)

afterAll(() => {
  rmSync(template, { recursive: true, force: true })
})

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'wt-setup-')))
  cpSync(template, base, { recursive: true })
  main = join(base, 'main')
  // the copied clone still names the template's origin: point it at its own
  const config = join(main, '.git/config')
  const text = readFileSync(config, 'utf8')
  if (!text.includes(template)) throw new Error(`no origin url to rewrite in ${config}`)
  writeFileSync(config, text.replaceAll(template, base))
})

afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('worktree-setup', { timeout: SPAWN_BUDGET_MS }, () => {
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

  describe('@dominevo/* links resolve to the worktree (planning#1143)', () => {
    /** main: workspaces packages/*, types (has a build step) and app, every @dominevo link at main's. */
    function seedWorkspaces(): void {
      writeFileSync(join(main, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }))
      mkdirSync(join(main, 'packages/types'), { recursive: true })
      writeFileSync(
        join(main, 'packages/types/package.json'),
        JSON.stringify({ name: '@dominevo/types', scripts: { build: 'x' } }),
      )
      mkdirSync(join(main, 'packages/types/dist'), { recursive: true })
      writeFileSync(join(main, 'packages/types/dist/index.js'), '')
      mkdirSync(join(main, 'packages/app'), { recursive: true })
      writeFileSync(join(main, 'packages/app/package.json'), JSON.stringify({ name: 'app' }))
      git(main, 'add', 'package.json', 'packages/types/package.json', 'packages/app/package.json')
      git(main, 'commit', '--quiet', '-m', 'ws')
      git(main, 'push', '--quiet', 'origin', 'main')
      mkdirSync(join(main, 'node_modules/@dominevo'), { recursive: true })
      symlinkSync(join(main, 'packages/types'), join(main, 'node_modules/@dominevo/types'))
      mkdirSync(join(main, 'packages/app/node_modules/@dominevo'), { recursive: true })
      mkdirSync(join(main, 'packages/app/node_modules/dep'), { recursive: true })
      symlinkSync(
        join(main, 'packages/types'),
        join(main, 'packages/app/node_modules/@dominevo/types'),
      )
    }
    const linksOf = (wt: string): string[] => [
      readlinkSync(join(wt, 'node_modules/@dominevo/types')),
      readlinkSync(join(wt, 'packages/app/node_modules/@dominevo/types')),
    ]

    it('a package this branch changed links to the worktree even before it is built', () => {
      seedWorkspaces()
      const wt = join(base, 'types-wt')
      git(main, 'worktree', 'add', '--quiet', '-b', 'types-change', wt, 'origin/main')
      writeFileSync(join(wt, 'packages/types/extra.ts'), 'export {}')
      git(wt, 'add', 'packages/types/extra.ts')
      git(wt, 'commit', '--quiet', '-m', 'types change')
      expect(setup(wt, '--link').code).toBe(0)
      const own = join(wt, 'packages/types')
      expect(linksOf(wt)).toEqual([own, own])
    })

    it('an unchanged, unbuilt package still falls back to main so it resolves', () => {
      seedWorkspaces()
      const wt = join(base, 'plain-wt')
      git(main, 'worktree', 'add', '--quiet', '-b', 'plain', wt, 'origin/main')
      expect(setup(wt, '--link').code).toBe(0)
      expect(linksOf(wt)).toEqual([join(main, 'packages/types'), join(main, 'packages/types')])
    })

    it('retargets the @dominevo links of a per-package node_modules dir that already exists', () => {
      seedWorkspaces()
      const wt = join(base, 'stale-wt')
      git(main, 'worktree', 'add', '--quiet', '-b', 'stale', wt, 'origin/main')
      mkdirSync(join(wt, 'packages/types/dist'), { recursive: true })
      writeFileSync(join(wt, 'packages/types/dist/index.js'), '')
      // an older run left a real per-package dir whose scope link points at main's
      mkdirSync(join(wt, 'packages/app/node_modules/@dominevo'), { recursive: true })
      symlinkSync(
        join(main, 'packages/types'),
        join(wt, 'packages/app/node_modules/@dominevo/types'),
      )
      expect(setup(wt, '--link').code).toBe(0)
      expect(linksOf(wt)).toEqual([join(wt, 'packages/types'), join(wt, 'packages/types')])
    })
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
