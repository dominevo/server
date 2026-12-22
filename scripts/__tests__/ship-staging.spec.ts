import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain .mjs script, no declaration file
import {
  activeStagingRuns,
  classifyRun,
  isStageGreen,
  rebaseResolvingGenerated,
  regenerateAfterRebase,
  stagingBranchName,
  waitForIdleStaging,
} from '../ship-staging.mjs'

// Every case waits on real git and bash processes: on a loaded machine the wait, not the
// result, passes the default 10 s.
vi.setConfig({ testTimeout: 60_000 })

const promote = join(import.meta.dirname, '../ci/promote-staging.sh')

describe('ship-staging pure logic', () => {
  it('names the staging branch from the current branch, or the sha from main/detached', () => {
    expect(stagingBranchName('fix/the thing', 'abcdef0123456789')).toBe('staging/fix/the-thing')
    expect(stagingBranchName('staging/x', 'abc')).toBe('staging/x')
    expect(stagingBranchName('main', 'abcdef0123456789')).toBe('staging/abcdef0123')
    expect(stagingBranchName('HEAD', 'abcdef0123456789')).toBe('staging/abcdef0123')
  })

  it('gates on the final verify:stage line only', () => {
    expect(isStageGreen('x\nverify:stage GREEN - typecheck: ok\n')).toBe(true)
    expect(isStageGreen('verify:stage GREEN\nverify:stage RED - stage build failed\n')).toBe(false)
    expect(isStageGreen('verify:push GREEN - ok')).toBe(false)
    expect(isStageGreen('')).toBe(false)
  })

  it('reads the last verdict line, whatever noise follows it (build warnings on stderr)', () => {
    const tail =
      'verify:push timing - 143s (GREEN)\ntest-slot: holding slot-0\n(!) Some chunks are larger than 500 kB\n'
    expect(isStageGreen(`verify:stage GREEN - typecheck: ok\n${tail}`)).toBe(true)
    expect(isStageGreen(`verify:stage GREEN\nverify:stage RED - stage build failed\n${tail}`)).toBe(
      false,
    )
    expect(isStageGreen(tail)).toBe(false)
  })

  it('classifies a finished run', () => {
    expect(
      classifyRun([
        { name: 'tests (core)', conclusion: 'success' },
        { name: 'promote', conclusion: 'success' },
      ]).kind,
    ).toBe('promoted')
    expect(
      classifyRun([
        { name: 'tests (core)', conclusion: 'failure' },
        { name: 'promote', conclusion: 'skipped' },
      ]),
    ).toEqual({ kind: 'red', failed: ['tests (core)'] })
    expect(
      classifyRun([
        { name: 'tests (core)', conclusion: 'success' },
        { name: 'promote', conclusion: 'failure' },
      ]).kind,
    ).toBe('promote-failed')
  })
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

interface Repo {
  readonly dir: string
  readonly bare: string
  readonly work: string
}

// Each git spawn costs ~0.2s on a loaded machine, so the remote and its clone
// are built ONCE and copied per test with plain fs calls (no spawn). The clone's
// remote url is rewritten in its config to point at the copied bare repo.
let template: Repo

// Hermetic, cheap git: no user/system config, no hooks, no background gc or
// fsmonitor daemon, a fixed default branch and identity. Inherited by every
// git the promote script spawns too.
const GIT_ENV: Readonly<Record<string, string>> = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_COUNT: '4',
  GIT_CONFIG_KEY_0: 'core.hooksPath',
  GIT_CONFIG_VALUE_0: '/dev/null',
  GIT_CONFIG_KEY_1: 'core.fsmonitor',
  GIT_CONFIG_VALUE_1: 'false',
  GIT_CONFIG_KEY_2: 'gc.auto',
  GIT_CONFIG_VALUE_2: '0',
  GIT_CONFIG_KEY_3: 'init.defaultBranch',
  GIT_CONFIG_VALUE_3: 'main',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
}
// The smart promote (D1166) asks nx which projects a side affects; these specs
// run in a temp repo with no nx, so that question simply fails and it refuses.
Object.assign(process.env, GIT_ENV, { PROMOTE_AFFECTED_CMD: 'false' })

// Three spawns in all: `init --bare`, one `fast-import` that writes the first
// commit, and `reset` to give the copied-in worktree its index. The worktree's
// .git is the bare repo plus a non-bare config with an origin remote.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), 'promote-template-'))
  const bare = join(dir, 'origin.git')
  const work = join(dir, 'work')
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare)
  execFileSync('git', ['fast-import', '--quiet'], {
    cwd: bare,
    input: [
      'commit refs/heads/main',
      'committer t <t@example.com> 1700000000 +0000',
      'data 3',
      'one',
      'M 100644 inline a.txt',
      'data 1',
      '1',
      '',
    ].join('\n'),
    stdio: ['pipe', 'ignore', 'pipe'],
  })
  cpSync(bare, join(work, '.git'), { recursive: true })
  writeFileSync(join(work, 'a.txt'), '1')
  writeFileSync(
    join(work, '.git', 'config'),
    [
      '[core]',
      '\trepositoryformatversion = 0',
      '\tfilemode = true',
      '\tbare = false',
      '[remote "origin"]',
      `\turl = ${bare}`,
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
      '[branch "main"]',
      '\tremote = origin',
      '\tmerge = refs/heads/main',
      '',
    ].join('\n'),
  )
  git(work, 'reset', '-q')
  template = { dir, bare, work }
})

afterAll(() => {
  rmSync(template.dir, { recursive: true, force: true })
})

function setup(): Repo {
  const dir = mkdtempSync(join(tmpdir(), 'promote-'))
  const bare = join(dir, 'origin.git')
  const work = join(dir, 'work')
  cpSync(template.bare, bare, { recursive: true })
  cpSync(template.work, work, { recursive: true })
  const config = join(work, '.git', 'config')
  writeFileSync(config, readFileSync(config, 'utf8').replaceAll(template.bare, bare))
  return { dir, bare, work }
}

interface NewCommit {
  readonly ref: string
  readonly file: string
  /** commit author e-mail and subject; default the fixture identity and the file name */
  readonly authorEmail?: string
  readonly subject?: string
  /** parent ref; default the template main */
  readonly parent?: string
}

// One `fast-import` writes any number of commits, each a child of the template's
// main with one added file, and the export-marks file hands back their shas: a
// commit costs no spawn of its own.
function commitsOnMain(work: string, commits: readonly NewCommit[]): string[] {
  const marks = join(work, '.git', 'marks')
  const stream = commits.flatMap((c, i) => [
    `commit ${c.ref}`,
    `mark :${i + 1}`,
    `author bot <${c.authorEmail ?? 't@example.com'}> 1700000100 +0000`,
    'committer t <t@example.com> 1700000100 +0000',
    `data ${Buffer.byteLength(c.subject ?? c.file)}`,
    c.subject ?? c.file,
    `from ${c.parent ?? 'refs/heads/main'}`,
    `M 100644 inline ${c.file}`,
    `data ${Buffer.byteLength(c.file)}`,
    c.file,
    '',
  ])
  execFileSync('git', ['fast-import', '--quiet', `--export-marks=${marks}`], {
    cwd: work,
    input: stream.join('\n'),
    stdio: ['pipe', 'ignore', 'pipe'],
  })
  const shaOf = new Map(
    readFileSync(marks, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split(' ') as [string, string]),
  )
  return commits.map((_, i) => shaOf.get(`:${i + 1}`) ?? '')
}

function run(work: string, sha: string, branch: string): { code: number; out: string } {
  try {
    const out = execFileSync('bash', [promote, sha, branch], {
      cwd: work,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, out }
  } catch (e) {
    const err = e as { status: number; stderr: string }
    return { code: err.status, out: err.stderr }
  }
}

describe('promote-staging.sh against a real remote', () => {
  it('fast-forwards main to the tested sha and deletes the staging branch', () => {
    const { dir, bare, work } = setup()
    try {
      const [sha] = commitsOnMain(work, [{ ref: 'refs/heads/tested', file: 'b.txt' }])
      git(work, 'push', 'origin', 'tested:refs/heads/staging/x')
      expect(run(work, sha, 'staging/x').code).toBe(0)
      expect(git(bare, 'rev-parse', 'main')).toBe(sha)
      expect(git(bare, 'branch', '--list', 'staging/x')).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses when main moved, and leaves main and the branch alone', () => {
    const { dir, bare, work } = setup()
    try {
      const [sha, moved] = commitsOnMain(work, [
        { ref: 'refs/heads/tested', file: 'b.txt' },
        { ref: 'refs/heads/moved', file: 'c.txt' },
      ])
      // one spawn: the tested sha lands on its staging branch, main moves past it
      git(work, 'push', 'origin', 'tested:refs/heads/staging/x', 'moved:refs/heads/main')
      const r = run(work, sha, 'staging/x')
      expect(r.code).toBe(1)
      expect(r.out).toContain('main moved')
      expect(git(bare, 'rev-parse', 'main')).toBe(moved)
      expect(git(bare, 'branch', '--list', 'staging/x')).toContain('staging/x')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses a change to workflow files, which the workflow token cannot push', () => {
    const { dir, bare, work } = setup()
    try {
      const [sha] = commitsOnMain(work, [
        { ref: 'refs/heads/tested', file: '.github/workflows/x.yml' },
      ])
      const r = run(work, sha, 'staging/x')
      expect(r.code).toBe(1)
      expect(r.out).toContain('.github/workflows')
      expect(git(bare, 'rev-parse', 'main')).not.toBe(sha)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  describe('main moved only by bot commits (D1148)', () => {
    const BOT = 'actions@github.com'
    const VIEWER = 'chore: viewer v0.1.68 (abc1234)'
    const PUBLISH = 'chore: publish packages (patch) [skip ci]'

    // main = template + the given main-side commits; staging = the tested commit,
    // based on the TEMPLATE main (it never saw the main-side commits).
    function movedMain(
      work: string,
      mainSide: readonly NewCommit[],
      tested: NewCommit,
    ): { sha: string; moved: string } {
      const made = commitsOnMain(work, [tested, ...mainSide])
      const sha = made[0] ?? ''
      // chain the main-side commits so main is a linear history past the template
      const refs = mainSide.map((c) => c.ref.replace('refs/heads/', ''))
      git(work, 'push', 'origin', 'tested:refs/heads/staging/x')
      let moved = ''
      for (const ref of refs) {
        git(work, 'push', '-f', 'origin', `${ref}:refs/heads/main`)
        moved = git(work, 'rev-parse', ref)
      }
      return { sha, moved }
    }

    it('absorbs viewer-pin and publish commits on disjoint paths, without a retest', () => {
      const { dir, bare, work } = setup()
      try {
        const { sha, moved } = movedMain(
          work,
          [
            {
              ref: 'refs/heads/bot1',
              file: 'viewer.pin',
              authorEmail: BOT,
              subject: VIEWER,
            },
          ],
          { ref: 'refs/heads/tested', file: 'b.txt' },
        )
        const r = run(work, sha, 'staging/x')
        expect(r.code).toBe(0)
        const main = git(bare, 'rev-parse', 'main')
        expect(main).not.toBe(sha)
        expect(main).not.toBe(moved)
        // main is the bot commit with the tested commit replayed on top
        expect(git(bare, 'rev-parse', 'main~1')).toBe(moved)
        expect(git(bare, 'show', 'main:b.txt')).toBe('b.txt')
        expect(git(bare, 'show', 'main:viewer.pin')).toBe('viewer.pin')
        expect(git(bare, 'branch', '--list', 'staging/x')).toBe('')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('absorbs two bot commits in a row', () => {
      const { dir, bare, work } = setup()
      try {
        const { sha } = movedMain(
          work,
          [
            {
              ref: 'refs/heads/bot1',
              file: 'viewer.pin',
              authorEmail: BOT,
              subject: VIEWER,
            },
            {
              ref: 'refs/heads/bot2',
              file: 'pkg.json',
              authorEmail: BOT,
              subject: PUBLISH,
              parent: 'refs/heads/bot1',
            },
          ],
          { ref: 'refs/heads/tested', file: 'b.txt' },
        )
        expect(run(work, sha, 'staging/x').code).toBe(0)
        expect(git(bare, 'show', 'main:b.txt')).toBe('b.txt')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('refuses when a human commit is on main', () => {
      const { dir, bare, work } = setup()
      try {
        const { sha, moved } = movedMain(work, [{ ref: 'refs/heads/human', file: 'c.txt' }], {
          ref: 'refs/heads/tested',
          file: 'b.txt',
        })
        const r = run(work, sha, 'staging/x')
        expect(r.code).toBe(1)
        expect(r.out).toContain('not a bot commit')
        expect(git(bare, 'rev-parse', 'main')).toBe(moved)
        expect(git(bare, 'branch', '--list', 'staging/x')).toContain('staging/x')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('refuses a bot-looking subject from a non-bot author', () => {
      const { dir, bare, work } = setup()
      try {
        const { sha, moved } = movedMain(
          work,
          [{ ref: 'refs/heads/fake', file: 'c.txt', subject: VIEWER }],
          { ref: 'refs/heads/tested', file: 'b.txt' },
        )
        expect(run(work, sha, 'staging/x').code).toBe(1)
        expect(git(bare, 'rev-parse', 'main')).toBe(moved)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('refuses when the bot commit and the tested commit touch the same path', () => {
      const { dir, bare, work } = setup()
      try {
        const { sha, moved } = movedMain(
          work,
          [
            {
              ref: 'refs/heads/bot1',
              file: 'same.txt',
              authorEmail: BOT,
              subject: VIEWER,
            },
          ],
          { ref: 'refs/heads/tested', file: 'same.txt' },
        )
        const r = run(work, sha, 'staging/x')
        expect(r.code).toBe(1)
        expect(r.out).toContain('same.txt')
        expect(git(bare, 'rev-parse', 'main')).toBe(moved)
        expect(git(bare, 'branch', '--list', 'staging/x')).toContain('staging/x')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})

describe('waiting for staging CI before a viewer pin', () => {
  const row = (headBranch: string, status: string) => ({
    headBranch,
    status,
    databaseId: 1,
  })

  it('only a not-completed run on a staging/* branch counts', () => {
    expect(
      activeStagingRuns([
        row('main', 'in_progress'),
        row('staging/a', 'completed'),
        row('staging/b', 'in_progress'),
        row('staging/c', 'queued'),
      ]).map((r) => r.headBranch),
    ).toEqual(['staging/b', 'staging/c'])
  })

  it('waits until the staging run completes', async () => {
    const polls = [[row('staging/a', 'in_progress')], [row('staging/a', 'in_progress')], []]
    let slept = 0
    const idle = await waitForIdleStaging({
      list: () => polls.shift() ?? [],
      sleep: async () => {
        slept++
      },
      timeoutMs: 1000,
      pollMs: 10,
    })
    expect(idle).toBe(true)
    expect(slept).toBe(2)
  })

  it('gives up after the bound while a staging run is still active', async () => {
    const idle = await waitForIdleStaging({
      list: () => [row('staging/a', 'in_progress')],
      sleep: async () => {},
      timeoutMs: 50,
      pollMs: 10,
    })
    expect(idle).toBe(false)
  })
})

describe('ship rebase resolving generated files (real git)', () => {
  const g = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, { cwd, encoding: 'utf8' })

  function repo(): string {
    const dir = mkdtempSync(join(tmpdir(), 'ship-rebase-'))
    g(dir, 'init', '-q', '-b', 'main')
    g(dir, 'config', 'user.email', 't@example.com')
    g(dir, 'config', 'user.name', 't')
    mkdirSync(join(dir, 'docs/reference'), { recursive: true })
    writeFileSync(join(dir, 'docs/reference/api.md'), 'base\n')
    writeFileSync(join(dir, 'src.txt'), 'base\n')
    writeFileSync(
      join(dir, 'CHANGELOG.md'),
      '# Changelog\n\n## [Unreleased]\n\n### Changed\n\n- base\n\n## [1.0.0] - 2026-01-01\n\n- old\n',
    )
    g(dir, 'add', '.')
    g(dir, 'commit', '-q', '-m', 'base')
    g(dir, 'branch', 'feature')
    return dir
  }
  const edit = (dir: string, file: string, from: string, to: string): void =>
    writeFileSync(join(dir, file), readFileSync(join(dir, file), 'utf8').replace(from, to))
  const land = (dir: string, branch: string, msg: string): void => {
    g(dir, 'checkout', '-q', branch)
    g(dir, 'add', '.')
    g(dir, 'commit', '-q', '-m', msg)
  }
  const rebase = (dir: string) => {
    g(dir, 'branch', '-f', 'origin-main', 'main')
    g(dir, 'checkout', '-q', 'feature')
    return rebaseResolvingGenerated(dir, 'origin-main')
  }

  it('takes upstream generated files, unions the changelog, and asks for a regeneration', () => {
    const dir = repo()
    edit(dir, 'docs/reference/api.md', 'base', 'upstream')
    edit(dir, 'CHANGELOG.md', '- base', '- base\n- upstream bullet')
    land(dir, 'main', 'up')
    g(dir, 'checkout', '-q', 'feature')
    edit(dir, 'docs/reference/api.md', 'base', 'mine')
    edit(dir, 'CHANGELOG.md', '- base', '- base\n- my bullet')
    writeFileSync(join(dir, 'new.txt'), 'x\n')
    land(dir, 'feature', 'mine')
    const r = rebase(dir)
    expect(r).toEqual({ ok: true, resolved: true })
    expect(readFileSync(join(dir, 'docs/reference/api.md'), 'utf8')).toBe('upstream\n')
    const log = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8')
    expect(log).toContain('- upstream bullet')
    expect(log).toContain('- my bullet')
    expect(log).not.toMatch(/<<<<<<<|>>>>>>>/)
    // the regeneration step commits what the generators changed
    const stub = (cmd: string, args: string[], opts: { cwd: string }) => {
      if (cmd === 'npm') {
        writeFileSync(join(opts.cwd, 'docs/reference/api.md'), 'regenerated\n')
        return { status: 0, stdout: '' }
      }
      return execFileSyncSafe(cmd, args, opts)
    }
    const regen = regenerateAfterRebase(dir, stub)
    expect(regen).toEqual({ ok: true, committed: true })
    expect(g(dir, 'log', '-1', '--format=%s')).toBe(
      'chore: regenerate codegen and reference after rebase\n',
    )
  })

  it('stops on a conflict in anything else, naming the file, and aborts the rebase', () => {
    const dir = repo()
    edit(dir, 'src.txt', 'base', 'upstream')
    edit(dir, 'docs/reference/api.md', 'base', 'upstream')
    land(dir, 'main', 'up')
    g(dir, 'checkout', '-q', 'feature')
    edit(dir, 'src.txt', 'base', 'mine')
    edit(dir, 'docs/reference/api.md', 'base', 'mine')
    land(dir, 'feature', 'mine')
    const r = rebase(dir)
    expect(r.ok).toBe(false)
    expect(r.manual).toEqual(['src.txt'])
    expect(g(dir, 'status', '--porcelain')).toBe('')
    expect(readFileSync(join(dir, 'src.txt'), 'utf8')).toBe('mine\n')
  })
})

function execFileSyncSafe(cmd: string, args: string[], opts: { cwd: string }) {
  const r = spawnSync(cmd, args, { ...opts, encoding: 'utf8' })
  return r
}
