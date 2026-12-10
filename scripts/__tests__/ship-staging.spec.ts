import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script, no declaration file
import { classifyRun, isStageGreen, stagingBranchName } from '../ship-staging.mjs'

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

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), 'promote-template-'))
  const bare = join(dir, 'origin.git')
  const work = join(dir, 'work')
  git(dir, 'init', '--bare', '-b', 'main', bare)
  git(dir, 'clone', bare, work)
  git(work, 'config', 'user.email', 't@example.com')
  git(work, 'config', 'user.name', 't')
  writeFileSync(join(work, 'a.txt'), '1')
  git(work, 'add', 'a.txt')
  git(work, 'commit', '-m', 'one')
  git(work, 'push', 'origin', 'HEAD:main')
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

function commitFile(work: string, file: string): string {
  mkdirSync(join(work, file, '..'), { recursive: true })
  writeFileSync(join(work, file), file)
  git(work, 'add', file)
  git(work, 'commit', '-m', file)
  return git(work, 'rev-parse', 'HEAD')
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
      const sha = commitFile(work, 'b.txt')
      git(work, 'push', 'origin', 'HEAD:refs/heads/staging/x')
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
      const sha = commitFile(work, 'b.txt')
      git(work, 'checkout', '-q', '-b', 'other', 'HEAD~1')
      const moved = commitFile(work, 'c.txt')
      // one spawn: the tested sha lands on its staging branch, main moves past it
      git(work, 'push', 'origin', `${sha}:refs/heads/staging/x`, 'HEAD:main')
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
      const sha = commitFile(work, '.github/workflows/x.yml')
      const r = run(work, sha, 'staging/x')
      expect(r.code).toBe(1)
      expect(r.out).toContain('.github/workflows')
      expect(git(bare, 'rev-parse', 'main')).not.toBe(sha)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
