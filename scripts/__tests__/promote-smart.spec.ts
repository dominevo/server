import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain .mjs script, no declaration file
import { decide, globalReason } from '../ci/promote-decision.mjs'

// Every case waits on real git and bash processes: on a loaded machine the wait, not the
// result, passes the default 10 s.
vi.setConfig({ testTimeout: 60_000 })

const promote = join(import.meta.dirname, '../ci/promote-staging.sh')

const IDENTITY: Readonly<Record<string, string>> = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...IDENTITY },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

// Stands in for nx: a project is `packages/<name>`; `a` has `b` as a dependent,
// the way a changed library affects its consumers.
const AFFECTED_STUB = `#!/usr/bin/env node
const fs = require('node:fs')
const set = new Set()
for (const f of fs.readFileSync(process.argv[2], 'utf8').split('\\n').filter(Boolean)) {
  const m = /^packages\\/([^/]+)\\//.exec(f)
  if (m) set.add(m[1])
}
// graph of the tree this runs in: packages/<name>/deps.json lists what <name> imports
const deps = {}
for (const n of fs.readdirSync('packages')) {
  try { deps[n] = JSON.parse(fs.readFileSync('packages/' + n + '/deps.json', 'utf8')) } catch {}
}
for (let grew = true; grew; ) {
  grew = false
  for (const [n, ds] of Object.entries(deps)) {
    if (!set.has(n) && ds.some((d) => set.has(d))) { set.add(n); grew = true }
  }
}
console.log([...set].sort().join(','))
`

interface Fixture {
  readonly dir: string
  readonly bare: string
  readonly work: string
}

function fixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'promote-smart-'))
  const bare = join(dir, 'origin.git')
  const work = join(dir, 'work')
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare)
  git(dir, 'clone', '-q', bare, work)
  git(work, 'checkout', '-q', '-b', 'main')
  for (const [f, c] of [
    ['packages/a/src/x.ts', 'a'],
    ['packages/b/src/y.ts', 'b'],
    ['packages/c/src/z.ts', 'c'],
    ['packages/d/src/w.ts', 'd'],
    ['packages/b/deps.json', '["a"]'],
    ['package.json', '{}'],
    ['docs/notes.md', 'one\ntwo\nthree\n'],
  ] as const) {
    mkdirSync(join(work, f, '..'), { recursive: true })
    writeFileSync(join(work, f), c)
  }
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'base')
  git(work, 'push', '-q', 'origin', 'main')
  writeFileSync(join(dir, 'affected.cjs'), AFFECTED_STUB)
  return { dir, bare, work }
}

function commitOn(
  work: string,
  branch: string,
  from: string,
  file: string,
  content: string,
): string {
  git(work, 'checkout', '-q', '-B', branch, from)
  mkdirSync(join(work, file, '..'), { recursive: true })
  writeFileSync(join(work, file), content)
  git(work, 'add', file)
  git(work, 'commit', '-q', '-m', `edit ${file}`)
  return git(work, 'rev-parse', 'HEAD')
}

/** main moves by one commit on `mainFile`; a staged commit based on the OLD main edits `stagedFile`. */
function scenario(
  fx: Fixture,
  mainFile: string,
  mainContent: string,
  stagedFile: string,
  stagedContent: string,
): { sha: string; moved: string } {
  const base = git(fx.work, 'rev-parse', 'main')
  const sha = commitOn(fx.work, 'tested', base, stagedFile, stagedContent)
  git(fx.work, 'push', '-q', 'origin', 'tested:refs/heads/staging/x')
  const moved = commitOn(fx.work, 'next', base, mainFile, mainContent)
  git(fx.work, 'push', '-q', 'origin', 'next:refs/heads/main')
  git(fx.work, 'checkout', '-q', 'main')
  return { sha, moved }
}

function run(fx: Fixture, sha: string): { code: number; out: string } {
  try {
    const out = execFileSync('bash', [promote, sha, 'staging/x'], {
      cwd: fx.work,
      encoding: 'utf8',
      env: {
        ...process.env,
        ...IDENTITY,
        PROMOTE_AFFECTED_CMD: `node ${join(fx.dir, 'affected.cjs')}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, out }
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string }
    return { code: err.status, out: `${err.stdout}${err.stderr}` }
  }
}

/** A pre-receive hook that makes `losses` pushes to main lose the race: main advances, the push is refused. */
function raceHook(fx: Fixture, losses: number): void {
  const hook = join(fx.bare, 'hooks/pre-receive')
  writeFileSync(
    hook,
    `#!/bin/bash
unset GIT_QUARANTINE_PATH GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
cd "${fx.bare}"
if ! grep -q 'refs/heads/main' /dev/stdin; then exit 0; fi
n=$(cat race-count 2>/dev/null || echo 0); n=$((n+1)); echo $n > race-count
if [ $n -le ${losses} ]; then
  tip=$(git rev-parse refs/heads/main)
  blob=$(echo $n | git hash-object -w --stdin)
  export GIT_INDEX_FILE="${fx.bare}/race-index"
  rm -f "$GIT_INDEX_FILE"
  git read-tree $tip
  git update-index --add --cacheinfo 100644,$blob,packages/c/src/race$n.ts
  c=$(git commit-tree $(git write-tree) -p $tip -m race$n)
  git update-ref refs/heads/main $c
  exit 1
fi
`,
  )
  chmodSync(hook, 0o755)
}

describe('promote-decision (pure)', () => {
  it('names a global input per rule', () => {
    for (const f of [
      'package.json',
      'packages/a/package.json',
      'package-lock.json',
      'tsconfig.base.json',
      'packages/a/tsconfig.json',
      'nx.json',
      '.github/workflows/ci.yml',
      'scripts/ci/promote-staging.sh',
      'packages/types/src/generated/x.ts',
      'packages/a/src/foo.cap.ts',
      'docs/reference/api.md',
      'scripts/check-x.ts',
    ]) {
      expect(globalReason(f), f).not.toBe('')
    }
    for (const f of ['packages/a/src/x.ts', 'server/backend/src/m.ts', 'docs/notes.md']) {
      expect(globalReason(f), f).toBe('')
    }
  })

  it('allows disjoint sets, refuses overlap and a global file', () => {
    const base = { mainFiles: ['packages/c/src/z.ts'], stagedFiles: ['packages/d/src/w.ts'] }
    expect(decide({ ...base, mainProjects: ['c'], stagedProjects: ['d'] }).allow).toBe(true)
    expect(decide({ ...base, mainProjects: ['c', 'd'], stagedProjects: ['d'] }).reason).toContain(
      'd',
    )
    expect(decide({ ...base, mainProjects: [], stagedProjects: ['d'] }).reason).toContain(
      'no affected project',
    )
    expect(
      decide({
        mainFiles: ['docs/x.md'],
        stagedFiles: ['packages/d/src/w.ts'],
        mainProjects: [],
        stagedProjects: ['d'],
      }).allow,
    ).toBe(true)
    expect(
      decide({ ...base, mainFiles: ['nx.json'], mainProjects: [], stagedProjects: ['d'] }).allow,
    ).toBe(false)
  })
})

describe('promote-staging.sh smart promote (D1166)', () => {
  it('rebases and pushes when main moved on a DISJOINT project, and logs why', () => {
    const fx = fixture()
    try {
      const { sha, moved } = scenario(fx, 'packages/c/src/z.ts', 'c2', 'packages/d/src/w.ts', 'd2')
      const r = run(fx, sha)
      expect(r.code, r.out).toBe(0)
      expect(r.out).toContain('SMART PROMOTE')
      expect(r.out).toContain('main projects:   c')
      expect(r.out).toContain('staged projects: d')
      expect(r.out).toContain('packages/c/src/z.ts')
      expect(r.out).toContain('packages/d/src/w.ts')
      expect(git(fx.bare, 'show', 'main:packages/c/src/z.ts')).toBe('c2')
      expect(git(fx.bare, 'show', 'main:packages/d/src/w.ts')).toBe('d2')
      expect(git(fx.bare, 'rev-parse', 'main~1')).toBe(moved)
      expect(git(fx.bare, 'branch', '--list', 'staging/x')).toBe('')
    } finally {
      rmSync(fx.dir, { recursive: true, force: true })
    }
  })

  it('refuses when the affected sets overlap (a dependent counts), with the reason', () => {
    const fx = fixture()
    try {
      // staged edits b; main edits a, and a's dependent is b
      const { sha, moved } = scenario(fx, 'packages/a/src/x.ts', 'a2', 'packages/b/src/y.ts', 'b2')
      const r = run(fx, sha)
      expect(r.code).toBe(1)
      expect(r.out).toContain('main moved')
      expect(r.out).toContain('overlap: b')
      expect(git(fx.bare, 'rev-parse', 'main')).toBe(moved)
      expect(git(fx.bare, 'branch', '--list', 'staging/x')).toContain('staging/x')
    } finally {
      rmSync(fx.dir, { recursive: true, force: true })
    }
  })

  it('refuses when only MAIN has the edge: main makes d import c, staged changes c', () => {
    const fx = fixture()
    try {
      const { sha, moved } = scenario(
        fx,
        'packages/d/deps.json',
        '["c"]',
        'packages/c/src/z.ts',
        'c2',
      )
      const r = run(fx, sha)
      expect(r.code).toBe(1)
      expect(r.out).toContain('overlap: d')
      expect(git(fx.bare, 'rev-parse', 'main')).toBe(moved)
    } finally {
      rmSync(fx.dir, { recursive: true, force: true })
    }
  })

  it('refuses when a side touches a global input, even on disjoint projects', () => {
    const fx = fixture()
    try {
      const { sha, moved } = scenario(fx, 'package.json', '{"v":1}', 'packages/d/src/w.ts', 'd2')
      const r = run(fx, sha)
      expect(r.code).toBe(1)
      expect(r.out).toContain('global input')
      expect(r.out).toContain('package.json')
      expect(git(fx.bare, 'rev-parse', 'main')).toBe(moved)
    } finally {
      rmSync(fx.dir, { recursive: true, force: true })
    }
  })

  it('refuses when the rebase conflicts, and leaves main alone', () => {
    const fx = fixture()
    try {
      // docs are scoped and own no project: the decision says yes, git says no
      const { sha, moved } = scenario(
        fx,
        'docs/notes.md',
        'main\ntwo\nthree\n',
        'docs/notes.md',
        'staged\ntwo\nthree\n',
      )
      const r = run(fx, sha)
      expect(r.code).toBe(1)
      expect(r.out).toContain('conflicts')
      expect(git(fx.bare, 'rev-parse', 'main')).toBe(moved)
      expect(git(fx.bare, 'branch', '--list', 'staging/x')).toContain('staging/x')
    } finally {
      rmSync(fx.dir, { recursive: true, force: true })
    }
  })

  it('decides again when main moves during the push, and then lands', () => {
    const fx = fixture()
    try {
      const { sha } = scenario(fx, 'packages/c/src/z.ts', 'c2', 'packages/d/src/w.ts', 'd2')
      raceHook(fx, 1)
      const r = run(fx, sha)
      expect(r.code, r.out).toBe(0)
      expect(r.out).toContain('main moved again while pushing (attempt 1 of 3)')
      expect(r.out).toContain('(attempt 2 of 3)')
      expect(git(fx.bare, 'show', 'main:packages/c/src/race1.ts')).toBe('1')
      expect(git(fx.bare, 'show', 'main:packages/d/src/w.ts')).toBe('d2')
    } finally {
      rmSync(fx.dir, { recursive: true, force: true })
    }
  })

  it('gives up after three lost races', () => {
    const fx = fixture()
    try {
      const { sha } = scenario(fx, 'packages/c/src/z.ts', 'c2', 'packages/d/src/w.ts', 'd2')
      raceHook(fx, 3)
      const r = run(fx, sha)
      expect(r.code).toBe(1)
      expect(r.out).toContain('main kept moving')
      expect(git(fx.bare, 'branch', '--list', 'staging/x')).toContain('staging/x')
      expect(() => git(fx.bare, 'show', 'main:packages/d/src/w.ts')).not.toThrow()
      expect(git(fx.bare, 'show', 'main:packages/d/src/w.ts')).toBe('d')
    } finally {
      rmSync(fx.dir, { recursive: true, force: true })
    }
  })
})
