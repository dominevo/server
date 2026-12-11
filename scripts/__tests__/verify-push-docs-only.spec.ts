import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = resolve('scripts/ci/verify-push.sh')
const LINK_CHECK = resolve('scripts/check-worktree-links.mjs')

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

function runVerify(cwd: string, home: string, ...args: string[]): string {
  return execFileSync('bash', ['scripts/ci/verify-push.sh', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      VERIFY_STAGE: '',
      VERIFY_TIMINGS_FILE: join(home, 'timings.jsonl'),
    },
  })
}

/**
 * planning#869: `npm run ship` waits for the line `verify:stage GREEN`; the
 * docs-only early exit printed `verify:push GREEN` under `--stage` too, so a
 * docs-only branch was never shipped although the gate passed.
 */
describe('verify-push.sh docs-only early exit', () => {
  let repo = ''
  let home = ''

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'verify-docs-only-'))
    home = mkdtempSync(join(tmpdir(), 'verify-docs-home-'))
    mkdirSync(join(repo, 'scripts/ci'), { recursive: true })
    copyFileSync(SCRIPT, join(repo, 'scripts/ci/verify-push.sh'))
    // verify-push.sh runs the worktree link check before anything else.
    copyFileSync(LINK_CHECK, join(repo, 'scripts/check-worktree-links.mjs'))
    git(repo, 'init', '-q')
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'test')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'base')
    mkdirSync(join(repo, 'docs'))
    writeFileSync(join(repo, 'docs/page.md'), '# page\n')
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  })

  it('prints the stage verdict line ship waits for when --stage is set', () => {
    const base = git(repo, 'rev-parse', 'HEAD').trim()
    const out = runVerify(repo, home, '--stage', '--base', base)
    const last = out.trim().split('\n').at(-1) ?? ''
    expect(last).toMatch(/^verify:stage GREEN\b/)
  })

  it('keeps the verify:push verdict line without --stage', () => {
    const base = git(repo, 'rev-parse', 'HEAD').trim()
    const out = runVerify(repo, home, '--base', base)
    const last = out.trim().split('\n').at(-1) ?? ''
    expect(last).toMatch(/^verify:push GREEN\b/)
  })
})
